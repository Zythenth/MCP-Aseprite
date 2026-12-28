import fs from "node:fs";
import os from "node:os";
import path from "node:path";
export const OWNED_BY_SERVER = "this server keeps its own records there, such as what people were asked to approve. Save it somewhere else.";
/**
 * Whether a file is in a folder that this server keeps for itself: the token, the work in progress, and what people
 * were asked to approve and answered. No tool writes there, even when an allowed folder holds it. Expects a path without links.
 */
export function belongsToServer(file, env = process.env) {
    const work = env.ASEPRITE_MCP_WORK_DIR?.trim();
    // Some disks take the same name in capitals for the same folder, so capitals never make a difference here.
    const target = path.resolve(file).toLowerCase();
    return [path.join(os.homedir(), ".aseprite-mcp"), ...(work ? [path.resolve(work)] : [])].some((folder) => {
        const places = [folder];
        try {
            places.push(fs.realpathSync(folder));
        }
        catch { /* It was not made yet. */ }
        return places.some((place) => target === place.toLowerCase() || target.startsWith(place.toLowerCase() + path.sep));
    });
}
//# sourceMappingURL=ownFolders.js.map