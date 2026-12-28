import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../logger.js";
export function daemonLogPath() {
    return path.join(os.homedir(), ".aseprite-mcp", "daemon.log");
}
const MAX_LOG_BYTES = 1024 * 1024;
/**
 * The log of the daemons that a server started. Without it there would be no way to know why one
 * ended. Several may start at the same time, so each one writes after the others.
 */
function openLog() {
    try {
        fs.mkdirSync(path.dirname(daemonLogPath()), { recursive: true, mode: 0o700 });
        const size = fs.statSync(daemonLogPath(), { throwIfNoEntry: false })?.size ?? 0;
        return fs.openSync(daemonLogPath(), size > MAX_LOG_BYTES ? "w" : "a", 0o600);
    }
    catch {
        return "ignore";
    }
}
/**
 * Starts a daemon that outlives this process. It works from the user folder, so that it does not
 * hold the project folder of the first conversation. `onEnd` is told when it ends right away.
 */
export function launchBridgeDaemon(onEnd) {
    const log = openLog();
    const child = spawn(process.execPath, [fileURLToPath(new URL("./daemon.js", import.meta.url))], {
        cwd: os.homedir(),
        env: process.env,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", "ignore", log],
    });
    if (log !== "ignore")
        fs.closeSync(log);
    child.once("error", (error) => {
        logger.error(`Could not launch the persistent Aseprite bridge daemon: ${error.message}`);
        onEnd({ code: "DAEMON_NOT_STARTED", message: `The bridge daemon could not be started: ${error.message}` });
    });
    child.once("exit", (code) => {
        onEnd({ code: "DAEMON_NOT_STARTED", message: `The bridge daemon ended right after it started (exit code ${code}). The reason is in ${daemonLogPath()}` });
    });
    child.unref();
    logger.info(`Persistent bridge daemon launch requested (pid ${child.pid ?? "pending"}).`);
}
//# sourceMappingURL=daemonLauncher.js.map