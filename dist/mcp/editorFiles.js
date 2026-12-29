import fs from "node:fs";
import { writeFilesSafely } from "../security/safeWrite.js";
/**
 * Exports files that only appear, or replace the old ones, after all of them were read back
 * whole. `texts` go with them: either everything is written or nothing is. A text may be made from the exported files.
 */
export async function exportFromEditor(dispatcher, exports, texts = [], 
/** Called with the finished files right before they take their places. */
onReady) {
    const { result, files } = await writeFilesSafely([...exports, ...texts].map((item) => item.target), async (temporaries) => {
        const results = [];
        for (const [index, item] of exports.entries()) {
            results.push(await dispatcher.send(item.command, { ...item.params, outputPath: temporaries[index] }));
            if (item.rework)
                Object.assign(results[index], item.rework(temporaries[index]));
        }
        for (const [index, { text }] of texts.entries())
            fs.writeFileSync(temporaries[exports.length + index], typeof text === "string" ? text : text(temporaries.slice(0, exports.length)), "utf8");
        return results;
    }, (results, index) => ({ width: results[index]?.width, height: results[index]?.height }), onReady && ((temporaries, results) => onReady(temporaries.slice(0, exports.length), results, temporaries.slice(exports.length))));
    return result.map((item, index) => ({ ...item, outputPath: exports[index].target.path, sizeBytes: files[index].sizeBytes }));
}
/**
 * Saves the active sprite. The editor writes a copy, the copy is read back and replaces the
 * file, and only then does the sprite take the name and stop being marked as modified.
 */
export async function saveActiveSprite(dispatcher, target, current) {
    const { result: copy, files } = await writeFilesSafely([target], ([temporary]) => dispatcher.send("save_sprite_copy", { filePath: temporary, expectedFilePath: current?.filename }), (result) => ({ width: result.width, height: result.height, frames: isImage(target.path) ? undefined : result.frames }));
    const filename = current?.filename ?? target.path;
    const saved = { success: true, filename, sizeBytes: files[0].sizeBytes };
    try {
        const marked = await dispatcher.send("mark_sprite_saved", {
            filePath: filename, documentId: copy.documentId, expectedRevision: copy.revision,
        });
        return {
            ...saved, isModified: marked.isModified, revision: marked.revision,
            message: `Saved sprite to ${target.path}`,
            ...(marked.isModified ? { warnings: ["The sprite changed while it was being saved. The file has the version from before the change; save again to include it."] } : {}),
        };
    }
    catch (error) {
        return {
            ...saved, isModified: true, revision: copy.revision,
            message: `Saved sprite to ${target.path}`,
            warnings: [`The file is complete, but the editor could not mark the sprite as saved: ${error instanceof Error ? error.message : String(error)}`],
        };
    }
}
function isImage(file) {
    return file.toLowerCase().endsWith(".png");
}
//# sourceMappingURL=editorFiles.js.map