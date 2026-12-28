/**
 * src/bridge/token.ts
 * Access token shared by the Aseprite extension, the daemon and the MCP servers of one user.
 * It lives in a file that only this user can read, unless ASEPRITE_BRIDGE_TOKEN replaces it.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseBridgeToken } from "../config.js";
import { logger } from "../logger.js";
/** The Lua bridge builds the same path; change both together. */
export function bridgeTokenPath() {
    return path.join(os.homedir(), ".aseprite-mcp", "bridge-token");
}
function readTokenFile(file) {
    let descriptor;
    try {
        descriptor = fs.openSync(file, "r");
    }
    catch (error) {
        if (error.code === "ENOENT")
            return undefined;
        throw new Error(`Could not read the access token in ${file} (${error.code ?? "unknown error"}).`);
    }
    try {
        const stat = fs.fstatSync(descriptor);
        const uid = process.getuid?.();
        if (!stat.isFile() || (uid !== undefined && stat.uid !== uid)) {
            throw new Error(`The access token in ${file} must be a regular file owned by the current user.`);
        }
        if (process.platform !== "win32" && (stat.mode & 0o077) !== 0) {
            fs.fchmodSync(descriptor, 0o600);
            logger.warn(`Other users could read ${file}; the permission was removed. Create a new token with: npm run setup:token -- --rotate`);
        }
        let token;
        try {
            token = parseBridgeToken(fs.readFileSync(descriptor, "utf8"));
        }
        catch {
            token = undefined;
        }
        if (!token)
            throw new Error(`The access token in ${file} is not valid. Create a new one with: npm run setup:token -- --rotate`);
        return token;
    }
    finally {
        fs.closeSync(descriptor);
    }
}
function writeTokenFile(file, replace) {
    const directory = path.dirname(file);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const draft = path.join(directory, `.bridge-token-${process.pid}-${randomBytes(6).toString("hex")}`);
    fs.writeFileSync(draft, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600, flag: "wx" });
    try {
        if (replace) {
            fs.renameSync(draft, file);
            return;
        }
        // A link never replaces an existing file, so two processes that start together agree on one token.
        fs.linkSync(draft, file);
    }
    catch (error) {
        if (replace || error.code !== "EEXIST")
            throw error;
    }
    finally {
        fs.rmSync(draft, { force: true });
    }
}
/** Current token, read again on every call so that a new one is used without a restart. */
export function readBridgeToken() {
    return parseBridgeToken(process.env.ASEPRITE_BRIDGE_TOKEN) ?? readTokenFile(bridgeTokenPath());
}
/** Current token. The first program to need it creates the file. */
export function ensureBridgeToken() {
    const existing = readBridgeToken();
    if (existing)
        return existing;
    writeTokenFile(bridgeTokenPath(), false);
    const created = readBridgeToken();
    if (!created)
        throw new Error(`Could not create the access token in ${bridgeTokenPath()}.`);
    return created;
}
/** Replaces the token file. Connections that are already open stay open. */
export function rotateBridgeToken() {
    writeTokenFile(bridgeTokenPath(), true);
}
//# sourceMappingURL=token.js.map