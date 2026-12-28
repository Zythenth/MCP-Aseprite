import { logger } from "../logger.js";
import { isOlder, ownBuild } from "./build.js";
import { launchBridgeDaemon } from "./daemonLauncher.js";
import { ConnectionProblem, newClientId, SharedBridgeClient } from "./sharedClient.js";
const RETRY_DELAY_MS = 1_000;
const SPAWN_COOLDOWN_MS = 5_000;
function isConnectionRefused(error) {
    if (typeof error !== "object" || error === null)
        return false;
    if ("code" in error && error.code === "ECONNREFUSED")
        return true;
    return error instanceof Error && error.message.includes("ECONNREFUSED");
}
/**
 * Keeps this process joined to the persistent daemon. The daemon is started when there is none and
 * outlives conversations, so Aseprite keeps one stable socket while MCP clients come and go.
 */
export class DaemonConnection {
    dispatcher;
    state;
    options;
    peer = null;
    retryTimer = null;
    joining = false;
    closed = false;
    launchedAt = 0;
    launchProblem = null;
    /** Only once: two servers with different code would go on replacing each other. */
    askedToRetire = false;
    clientId = newClientId();
    constructor(dispatcher, state, options) {
        this.dispatcher = dispatcher;
        this.state = state;
        this.options = options;
    }
    async start() {
        if (this.closed || this.peer || this.joining)
            return;
        this.joining = true;
        const { port } = this.options;
        const peer = new SharedBridgeClient(this.dispatcher, this.state, { ...this.options, clientId: this.clientId });
        this.peer = peer;
        peer.once("disconnect", () => {
            if (this.peer !== peer)
                return;
            this.peer = null;
            this.retry({ code: "DAEMON_STOPPED", message: "The bridge daemon stopped; starting it again." });
        });
        try {
            await peer.connect();
            if (this.closed)
                return await peer.close();
            if (this.peer !== peer)
                return;
            if (this.isOutdated(peer)) {
                this.askedToRetire = true;
                logger.info("The daemon on this port runs other code; asking it for its place.");
                this.peer = null;
                peer.retireDaemon();
                await peer.close();
                this.retry({ code: "DAEMON_REPLACED", message: "The bridge daemon was from another version; a new one is taking its place." });
                return;
            }
            this.launchProblem = null;
            this.state.setDaemon(peer.getDaemon());
            logger.info(`Joined the persistent Aseprite bridge on port ${port}.`);
        }
        catch (error) {
            if (this.peer === peer)
                this.peer = null;
            await peer.close().catch(() => undefined);
            if (this.closed)
                return;
            this.state.setDaemon(null);
            if (isConnectionRefused(error)) {
                if (Date.now() - this.launchedAt >= SPAWN_COOLDOWN_MS) {
                    this.launchedAt = Date.now();
                    (this.options.launch ?? launchBridgeDaemon)((problem) => { this.launchProblem = problem; });
                }
                this.retry(this.launchProblem ?? { code: "DAEMON_STARTING", message: `Starting the bridge daemon on port ${port}. Try again in a few seconds.` });
            }
            else {
                const message = error instanceof Error ? error.message : String(error);
                logger.warn(`Could not join the persistent bridge: ${message}`);
                this.retry({ code: error instanceof ConnectionProblem ? error.code : "DAEMON_UNREACHABLE", message });
            }
        }
        finally {
            this.joining = false;
        }
    }
    async close() {
        this.closed = true;
        if (this.retryTimer)
            clearTimeout(this.retryTimer);
        await this.peer?.close();
        this.peer = null;
    }
    isOutdated(peer) {
        const [daemon, own] = [peer.getDaemon(), ownBuild()];
        return !this.askedToRetire && daemon?.build !== own.build && !(daemon && isOlder(own.version, daemon.version));
    }
    retry(issue) {
        this.state.setConnectionIssue(issue);
        if (this.retryTimer || this.closed)
            return;
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            void this.start().catch((error) => logger.error("Bridge retry failed unexpectedly:", error));
        }, RETRY_DELAY_MS);
    }
}
//# sourceMappingURL=connection.js.map