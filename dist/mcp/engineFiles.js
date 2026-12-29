import fs from "node:fs";
import path from "node:path";
import { atlasProblems, buildAtlas, writeAtlas } from "../export/atlas.js";
import { layOutSheet, regionOf } from "../export/sheetLayout.js";
import { trimSheet } from "../export/trim.js";
import { listNumbers } from "../image/numberRuns.js";
import { decodePngBufferSync, encodeRgbaToPngBuffer } from "../image/png.js";
import { checkAgainstProfile, describeDeviation } from "../project-profile/check.js";
import { readTagName } from "../project-profile/profile.js";
import { requireTagNames, resolveAnimationPlayback } from "./animationSelection.js";
import { exportFromEditor } from "./editorFiles.js";
function godotString(value) {
    return JSON.stringify(value).replace(/^"|"$/g, "");
}
/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
function godotSpriteFrames({ frames, animations, canvas }, texturePath) {
    // With the margin, a frame that was cut has the size of the canvas again, and its art is where it was.
    const marginOf = ({ width, height, offset }) => canvas && offset && (width < canvas.width || height < canvas.height) ? `\nmargin = Rect2(${offset.x}, ${offset.y}, ${canvas.width - width}, ${canvas.height - height})` : "";
    const regions = frames.map((frame, index) => `[sub_resource type="AtlasTexture" id="AtlasTexture_${index + 1}"]\natlas = ExtResource("1_texture")\nregion = Rect2(${frame.x}, ${frame.y}, ${frame.width}, ${frame.height})${marginOf(frame)}`);
    // With a speed of 1, the duration of a frame is in seconds.
    const played = animations.map((animation) => `{
"frames": [${animation.frames.map((frame) => `{
"duration": ${frames[frame].durationMs / 1000},
"texture": SubResource("AtlasTexture_${frame + 1}")
}`).join(", ")}],
"loop": ${animation.loop},
"name": &"${godotString(animation.name)}",
"speed": 1.0
}`);
    return `[gd_resource type="SpriteFrames" load_steps=${frames.length + 2} format=3]\n\n[ext_resource type="Texture2D" path="${godotString(texturePath)}" id="1_texture"]\n\n${regions.join("\n\n")}\n\n[resource]\nanimations = [${played.join(", ")}]\n`;
}
/** The piece as if it had only the frames of its tags. They are numbered again, and `frameNumbers` has what they are in the sprite. */
function withoutLoose({ inspection, anchors, events, regions, leftOut }) {
    const all = inspection.frames.map(({ frameNumber }) => frameNumber), tagged = all.filter((frame) => inspection.tags.some(({ from, to }) => frame >= from && frame <= to));
    const number = new Map(tagged.map((frame, index) => [frame, index + 1]));
    return {
        frameNumbers: tagged, loose: all.filter((frame) => !number.has(frame)),
        inspection: {
            ...inspection, frames: inspection.frames.filter(({ frameNumber }) => number.has(frameNumber)).map((frame) => ({ ...frame, frameNumber: number.get(frame.frameNumber) })),
            tags: inspection.tags.map((tag) => ({ ...tag, from: number.get(tag.from), to: number.get(tag.to) })),
        },
        anchors: anchors.map(({ name, positions }) => ({ name, positions: positions.filter((_, index) => number.has(index + 1)) })),
        regions: regions.map(({ name, places }) => ({ name, places: places.filter((_, index) => number.has(index + 1)) })), leftOut,
        events: events.filter(({ frameNumber }) => number.has(frameNumber)).map((event) => ({ ...event, frameNumber: number.get(event.frameNumber) })),
    };
}
/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export async function writeEngineFiles(dispatcher, whole, { files, id, assetId, delivery, profile, onlyTagged, trim, columns, spacing, scale, texturePath, sheet, onReady }) {
    if (!whole.inspection.frames.length)
        throw new Error("The sprite has no frames.");
    requireTagNames(whole.inspection.tags);
    const tagged = whole.inspection.tags.length ? withoutLoose(whole) : null;
    if (trim && columns !== undefined)
        throw new Error("With trim, the frames have different sizes and there are no columns. Leave out one of the two.");
    const { inspection, anchors, events, regions } = onlyTagged && tagged ? tagged : whole, frameNumbers = onlyTagged && tagged ? tagged.frameNumbers : whole.inspection.frames.map(({ frameNumber }) => frameNumber);
    const animations = (inspection.tags.length ? inspection.tags.map(({ name }) => name) : [null]).map((name) => {
        const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
        return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
    });
    const layout = layOutSheet(inspection, { columns, spacing, scale });
    // Only the names: what the piece is about is not known here.
    const outsideProfile = profile ? checkAgainstProfile({ ...profile, factions: undefined, types: undefined, categories: undefined }, { assetId, subject: {}, width: inspection.width, height: inspection.height, frames: [], tags: [], anchors, events }).map(describeDeviation) : [];
    const loose = tagged?.loose ?? [], lost = onlyTagged ? whole.events.filter(({ frameNumber }) => loose.includes(frameNumber)) : [];
    const told = {
        frames: frameNumbers.length, ...(trim ? {} : { columns: layout.columns }), events: whole.events.filter((event) => !lost.includes(event)), outsideProfile,
        warnings: [...(loose.length && !onlyTagged ? [looseWarning(loose)] : []), ...lost.map(({ name, frameNumber }) => `The event '${name}' did not go, because frame ${frameNumber} is in no tag.`), ...whole.leftOut],
    };
    let atlas, trimmed;
    const cut = (png) => {
        const before = decodePngBufferSync(fs.readFileSync(png)), scaled = ({ x, y, width, height }) => ({ x: x * scale, y: y * scale, width: width * scale, height: height * scale });
        const { image, frames } = trimSheet(before, inspection.frames.map((_, index) => regionOf(index, layout)), inspection.frames.map((_, index) => regions.flatMap(({ places }) => places[index] ? [scaled(places[index].box)] : [])), spacing);
        fs.writeFileSync(png, encodeRgbaToPngBuffer(image.data, image.width, image.height, { deflateLevel: 9 }));
        trimmed = frames;
        told.trimmed = { before: before.width * before.height, after: image.width * image.height };
        return { width: image.width, height: image.height };
    };
    /** From the sheet that was just written, so that the atlas is about those pixels. */
    const describe = (png) => {
        if (atlas)
            return atlas;
        const image = decodePngBufferSync(fs.readFileSync(png));
        const built = buildAtlas({
            id, delivery, file: path.basename(files.png.path), image, scale, layout, durationsMs: inspection.frames.map(({ durationMs }) => durationMs), anchors, events, animations, regions, trimmed,
            readName: profile ? (name) => readTagName(profile, name) ?? { action: name, direction: null } : undefined,
        });
        const problems = atlasProblems(built, image);
        if (problems.length)
            throw new Error(`The atlas would be wrong, so nothing was written: ${problems.slice(0, 5).join(" ")}`);
        return atlas = built;
    };
    const [exported] = await exportFromEditor(dispatcher, [{ ...sheet({ frameNumbers, columns: layout.columns, spacing, scale }), target: files.png, ...(trim ? { rework: cut } : {}) }], [
        { target: files.godot, text: ([png]) => godotSpriteFrames(describe(png), texturePath) },
        { target: files.atlas, text: ([png]) => writeAtlas(describe(png)) },
    ], onReady && ((exportedFiles, _results, texts) => onReady([...exportedFiles, ...texts], told)));
    return { ...told, exported };
}
const looseWarning = (loose) => `Frame${loose.length > 1 ? "s" : ""} ${listNumbers(loose)} ${loose.length > 1 ? "are" : "is"} in no animation, and went in the sheet. With onlyTagged, only the frames of the tags go.`;
//# sourceMappingURL=engineFiles.js.map