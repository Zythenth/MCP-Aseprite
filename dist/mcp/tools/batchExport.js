import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { SHEET_LIMITS } from "../../bridge/contracts/commands.js";
import { BatchRecord, hashFile } from "../../export/batchRecord.js";
import { getAllowedRoots, isPathWithinRoots, resolveProjectPath, resolveProjectRoot, validateDirectoryPath, validateExportPngPath, validateSaveAsPath } from "../../security/fileAccess.js";
import { checkBeforeOpening } from "../../security/fileIntegrity.js";
import { bridgeToolError, DRAFT } from "./common.js";
import { loadProfile } from "../../project-profile/profile.js";
import { eventsOf } from "../animationSelection.js";
import { exportFromEditor } from "../editorFiles.js";
import { writeEngineFiles } from "../engineFiles.js";
import { anchorsOf, regionsOf } from "../projectProfile.js";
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
const pathsOf = ({ outputPath, godotPath, atlasPath }) => [outputPath, godotPath, atlasPath].filter((file) => file !== undefined);
export function registerBatchExportTools(server, dispatcher, recordFolder = null) {
    server.tool("batch_export_sprites", "Exports every .ase/.aseprite under an approved directory as PNG frames, as spritesheets, or ready for a game, at one or more integer scales. Existing files stay, unless asked. If a batch is cut, the same call goes on from where it stopped. The sprites open in the editor are not touched.", {
        inputDirectory: z.string().min(1),
        outputDirectory: z.string().min(1),
        format: z.enum(["png", "spritesheet", "engine"]).default("png").describe("'engine' writes for each sprite what export_engine_assets does, with the events that its tags have"),
        scales: z.array(z.number().int().min(1).max(8)).min(1).max(8).default([1]),
        columns: z.number().int().min(1).max(SHEET_LIMITS.columns).optional().describe("Default: one row, or a grid when it would be too wide. The answer says how many"),
        spacing: z.number().int().min(0).max(64).default(0),
        onlyTagged: z.boolean().default(false).describe("For engine: leaves out the frames that are in no tag"),
        trim: z.boolean().default(false).describe("For engine: cuts the empty margins of each frame"),
        godotFolder: z.string().regex(/^res:\/\/[^"\n]*$/, "Start with res://").max(400).default("res://").describe("For engine: where outputDirectory is in the Godot project"),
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
            const engine = args.format === "engine", profile = engine ? loadProfile() : null;
            const planned = [];
            for (const sourcePath of sources) {
                const relativeStem = safeRelativeStem(inputDirectory, sourcePath);
                for (const scale of [...new Set(args.scales)].sort((a, b) => a - b)) {
                    const suffix = scale === 1 ? "" : `@${scale}x`;
                    const fileName = `${relativeStem}${suffix}${args.format === "png" ? "" : "_spritesheet"}.png`;
                    const outputPath = path.resolve(outputDirectory, fileName);
                    if (!isPathWithinRoots(outputPath, roots))
                        throw new Error(`Batch output escapes configured roots: ${outputPath}`);
                    planned.push({ sourcePath, scale, outputPath, ...(engine ? { godotPath: path.resolve(outputDirectory, `${relativeStem}${suffix}.tres`), atlasPath: path.resolve(outputDirectory, `${relativeStem}${suffix}.engine.json`) } : {}) });
                }
            }
            const taken = new Map(), sameFile = (file) => process.platform === "linux" ? file : file.toLowerCase();
            for (const item of planned)
                for (const file of pathsOf(item)) {
                    const other = taken.get(sameFile(file));
                    if (other !== undefined)
                        throw new Error(`'${other}' and '${item.sourcePath}' would both be written to ${file}. Rename one of them, or export them apart.`);
                    taken.set(sameFile(file), item.sourcePath);
                }
            // Before the first file is written, so that a damaged one does not leave half a batch.
            for (const sourcePath of sources)
                checkBeforeOpening(sourcePath);
            const hashes = new Map(sources.map((sourcePath) => [sourcePath, hashFile(sourcePath)]));
            const record = new BatchRecord(recordFolder, { inputDirectory, outputDirectory, format: args.format, columns: args.columns ?? null, spacing: args.spacing, ...(engine ? { onlyTagged: args.onlyTagged, trim: args.trim, godotFolder: args.godotFolder } : {}) });
            // To overwrite is to do it all again, except for what this same batch did before it was cut.
            if (args.overwrite && record.complete)
                record.restart();
            const done = new Map(planned.flatMap((item) => {
                const known = pathsOf(item).map((file) => record.done(file, hashes.get(item.sourcePath)));
                return known.every((one) => one !== null) ? [[item.outputPath, known[0]]] : [];
            }));
            // Of a sprite that was cut between its files, the ones that this batch wrote may be written again.
            const ours = new Set(planned.flatMap((item) => pathsOf(item).filter((file) => record.done(file, hashes.get(item.sourcePath))))), replaces = (file) => args.overwrite || ours.has(file);
            if (!args.overwrite) {
                const conflicts = planned.filter((item) => !done.has(item.outputPath)).flatMap(pathsOf).filter((file) => !ours.has(file) && fs.existsSync(file));
                if (conflicts.length)
                    throw new Error(`Refusing to overwrite ${conflicts.length} existing batch output(s), starting with ${conflicts[0]}.`);
            }
            const outputs = [];
            const unsaved = new Set();
            for (const { sourcePath, scale, outputPath, godotPath, atlasPath } of planned) {
                const known = done.get(outputPath);
                if (known) {
                    outputs.push({ sourcePath, outputPath, scale, frames: known.frames, columns: known.columns, ...(engine ? { godotPath, atlasPath, ...known.told } : {}), alreadyDone: true });
                    continue;
                }
                try {
                    const folder = resolveProjectPath(path.dirname(outputPath), roots, projectRoot);
                    await fs.promises.mkdir(folder, { recursive: true });
                    const target = { path: validateExportPngPath(outputPath, replaces(outputPath), roots, true, projectRoot), overwrite: replaces(outputPath) };
                    if (godotPath && atlasPath) {
                        const { inspection, slices } = await dispatcher.send("inspect_file", { filePath: sourcePath }, 30_000);
                        const anchors = anchorsOf(slices, inspection.frames.length), events = eventsOf(inspection.tags), id = path.basename(sourcePath, path.extname(sourcePath)), inGame = path.relative(outputDirectory, outputPath).split(path.sep).join("/");
                        const text = (file, extension) => ({ path: validateSaveAsPath(file, replaces(file), [extension], roots, true, projectRoot), overwrite: replaces(file) });
                        const files = [outputPath, godotPath, atlasPath];
                        const tellOf = ({ events: went, warnings, outsideProfile, trimmed }) => { const said = [...warnings, ...outsideProfile]; return { tags: inspection.tags.map(({ name }) => name), anchors: anchors.map(({ name }) => name), events: went.length, ...(trimmed ? { trimmed } : {}), ...(said.length ? { warnings: said } : {}) }; };
                        const written = await writeEngineFiles(dispatcher, { inspection, anchors, events, ...regionsOf(slices, inspection.frames.length, inspection) }, {
                            files: { png: target, godot: text(godotPath, ".tres"), atlas: text(atlasPath, ".json") }, id, assetId: id, delivery: DRAFT, profile, onlyTagged: args.onlyTagged, trim: args.trim, columns: args.columns, spacing: args.spacing, scale,
                            texturePath: `${args.godotFolder.replace(/\/?$/, "/").replace(/^res:\/\/\/$/, "res://")}${inGame}`,
                            sheet: (params) => ({ command: "export_file", params: { filePath: sourcePath, format: "spritesheet", ...params } }),
                            onReady: (ready, made) => ready.forEach((file, index) => record.add({ output: files[index], source: sourcePath, sourceHash: hashes.get(sourcePath), hash: hashFile(file), frames: made.frames, columns: made.columns, ...(index === 0 ? { told: tellOf(made) } : {}) })),
                        });
                        outputs.push({ sourcePath, outputPath: target.path, godotPath, atlasPath, scale, frames: written.frames, columns: written.columns, ...tellOf(written) });
                        if (written.exported.unsavedInEditor)
                            unsaved.add(sourcePath);
                        continue;
                    }
                    const [exported] = await exportFromEditor(dispatcher, [{
                            command: "export_file", target,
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
                        }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=batchExport.js.map