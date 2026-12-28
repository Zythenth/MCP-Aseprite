import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SHEET_LIMITS } from "../../bridge/contracts/commands.js";
import { BatchRecord, hashFile } from "../../export/batchRecord.js";
import { getAllowedRoots, isPathWithinRoots, resolveProjectPath, resolveProjectRoot, validateDirectoryPath, validateExportPngPath } from "../../security/fileAccess.js";
import { checkBeforeOpening } from "../../security/fileIntegrity.js";
import { bridgeToolError, DRAFT } from "./common.js";
import { exportFromEditor } from "../editorFiles.js";
const MAX_BATCH_FILES = 256;
async function findSpriteFiles(directory) {
    const result = [];
    async function visit(current) {
        for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
            const candidate = path.join(current, entry.name);
            if (entry.isDirectory())
                await visit(candidate);
            else if (entry.isFile() && [".ase", ".aseprite"].includes(path.extname(entry.name).toLowerCase())) {
                result.push(candidate);
                if (result.length > MAX_BATCH_FILES)
                    throw new Error(`Batch export is limited to ${MAX_BATCH_FILES} source sprites.`);
            }
        }
    }
    await visit(directory);
    return result.sort((left, right) => left.localeCompare(right));
}
function safeRelativeStem(inputDirectory, sourcePath) {
    const relative = path.relative(inputDirectory, sourcePath);
    const noExtension = relative.slice(0, -path.extname(relative).length);
    if (!noExtension || noExtension.startsWith("..") || path.isAbsolute(noExtension))
        throw new Error(`Invalid batch source path: ${sourcePath}`);
    return noExtension;
}
export function registerBatchExportTools(server, dispatcher, recordFolder = null) {
    server.tool("batch_export_sprites", "Exports every .ase/.aseprite under an approved directory as PNG frames or spritesheets at one or more integer scales. Existing files are never overwritten unless explicitly requested. If a batch is cut, the same call goes on from where it stopped. The sprites open in the editor are not touched.", {
        inputDirectory: z.string().min(1),
        outputDirectory: z.string().min(1),
        format: z.enum(["png", "spritesheet"]).default("png"),
        scales: z.array(z.number().int().min(1).max(8)).min(1).max(8).default([1]),
        columns: z.number().int().min(1).max(SHEET_LIMITS.columns).optional().describe("Default: one row, or a grid when it would be too wide. The answer says how many"),
        spacing: z.number().int().min(0).max(64).default(0),
        overwrite: z.boolean().default(false),
    }, async (args) => {
        try {
            const roots = getAllowedRoots();
            const projectRoot = resolveProjectRoot(undefined, roots);
            const inputDirectory = validateDirectoryPath(args.inputDirectory, roots, true, projectRoot);
            const outputDirectory = validateDirectoryPath(args.outputDirectory, roots, true, projectRoot);
            const sources = await findSpriteFiles(inputDirectory);
            if (!sources.length)
                throw new Error("No .ase or .aseprite files found in inputDirectory.");
            const planned = [];
            for (const sourcePath of sources) {
                const relativeStem = safeRelativeStem(inputDirectory, sourcePath);
                for (const scale of [...new Set(args.scales)].sort((a, b) => a - b)) {
                    const suffix = scale === 1 ? "" : `@${scale}x`;
                    const fileName = `${relativeStem}${suffix}${args.format === "spritesheet" ? "_spritesheet" : ""}.png`;
                    const outputPath = path.resolve(outputDirectory, fileName);
                    if (!isPathWithinRoots(outputPath, roots))
                        throw new Error(`Batch output escapes configured roots: ${outputPath}`);
                    planned.push({ sourcePath, scale, outputPath });
                }
            }
            // Before the first file is written, so that a damaged one does not leave half a batch.
            for (const sourcePath of sources)
                checkBeforeOpening(sourcePath);
            const hashes = new Map(sources.map((sourcePath) => [sourcePath, hashFile(sourcePath)]));
            const record = new BatchRecord(recordFolder, { inputDirectory, outputDirectory, format: args.format, columns: args.columns ?? null, spacing: args.spacing });
            // To overwrite is to do it all again, except for what this same batch did before it was cut.
            if (args.overwrite && record.complete)
                record.restart();
            const done = new Map(planned.flatMap(({ sourcePath, outputPath }) => { const known = record.done(outputPath, hashes.get(sourcePath)); return known ? [[outputPath, known]] : []; }));
            if (!args.overwrite) {
                const conflicts = planned.filter((item) => !done.has(item.outputPath) && fs.existsSync(item.outputPath));
                if (conflicts.length)
                    throw new Error(`Refusing to overwrite ${conflicts.length} existing batch output(s), starting with ${conflicts[0].outputPath}.`);
            }
            const outputs = [];
            const unsaved = new Set();
            for (const { sourcePath, scale, outputPath } of planned) {
                const known = done.get(outputPath);
                if (known) {
                    outputs.push({ sourcePath, outputPath, scale, frames: known.frames, columns: known.columns, alreadyDone: true });
                    continue;
                }
                try {
                    const folder = resolveProjectPath(path.dirname(outputPath), roots, projectRoot);
                    await fs.promises.mkdir(folder, { recursive: true });
                    const target = { path: validateExportPngPath(outputPath, args.overwrite, roots, true, projectRoot), overwrite: args.overwrite };
                    const [exported] = await exportFromEditor(dispatcher, [{
                            command: "export_file", target, timeoutMs: 60_000,
                            params: { filePath: sourcePath, format: args.format, scale, columns: args.columns, spacing: args.spacing },
                        }], [], ([ready], [result]) => record.add({ output: outputPath, source: sourcePath, sourceHash: hashes.get(sourcePath), hash: hashFile(ready), frames: result.frames, columns: result.columns }));
                    outputs.push({ sourcePath, outputPath: target.path, scale, frames: exported.frames, columns: exported.columns });
                    if (exported.unsavedInEditor)
                        unsaved.add(sourcePath);
                }
                catch (error) {
                    if (error instanceof Error && outputs.length)
                        error.message += ` The batch stopped at '${sourcePath}'. ${outputs.length} of ${planned.length} files are done. The same call goes on from there.`;
                    throw error;
                }
            }
            record.finish();
            return { content: [{ type: "text", text: JSON.stringify({
                            ...DRAFT,
                            success: true, inputDirectory, outputDirectory, format: args.format, filesProcessed: sources.length, ...(done.size ? { alreadyDone: done.size } : {}), outputs,
                            ...(unsaved.size ? { warnings: [`These are open with changes that were not saved. The files have what is on the disk: ${[...unsaved].join(", ")}`] } : {}),
                        }, null, 2) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=batchExport.js.map