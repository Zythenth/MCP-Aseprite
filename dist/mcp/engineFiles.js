import fs from "node:fs";
import path from "node:path";
import { atlasProblems, buildAtlas, writeAtlas } from "../export/atlas.js";
import { layOutSheet } from "../export/sheetLayout.js";
import { listNumbers } from "../image/numberRuns.js";
import { decodePngBufferSync } from "../image/png.js";
import { checkAgainstProfile, describeDeviation } from "../project-profile/check.js";
import { readTagName } from "../project-profile/profile.js";
import { requireTagNames, resolveAnimationPlayback } from "./animationSelection.js";
import { exportFromEditor } from "./editorFiles.js";
function godotString(value) {
    return JSON.stringify(value).replace(/^"|"$/g, "");
}
/** The same regions and animations as in the atlas, as a resource that Godot 4 opens by itself. */
function godotSpriteFrames({ frames, animations }, texturePath) {
    const regions = frames.map(({ x, y, width, height }, index) => `[sub_resource type="AtlasTexture" id="AtlasTexture_${index + 1}"]\natlas = ExtResource("1_texture")\nregion = Rect2(${x}, ${y}, ${width}, ${height})`);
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
function withoutLoose({ inspection, anchors, events }) {
    const all = inspection.frames.map(({ frameNumber }) => frameNumber), tagged = all.filter((frame) => inspection.tags.some(({ from, to }) => frame >= from && frame <= to));
    const number = new Map(tagged.map((frame, index) => [frame, index + 1]));
    return {
        frameNumbers: tagged, loose: all.filter((frame) => !number.has(frame)),
        inspection: {
            ...inspection, frames: inspection.frames.filter(({ frameNumber }) => number.has(frameNumber)).map((frame) => ({ ...frame, frameNumber: number.get(frame.frameNumber) })),
            tags: inspection.tags.map((tag) => ({ ...tag, from: number.get(tag.from), to: number.get(tag.to) })),
        },
        anchors: anchors.map(({ name, positions }) => ({ name, positions: positions.filter((_, index) => number.has(index + 1)) })),
        events: events.filter(({ frameNumber }) => number.has(frameNumber)).map((event) => ({ ...event, frameNumber: number.get(event.frameNumber) })),
    };
}
/** A sheet, its atlas and the same as a SpriteFrames. Either the three of them are written, or none is. */
export async function writeEngineFiles(dispatcher, whole, { files, id, assetId, delivery, profile, onlyTagged, columns, spacing, scale, texturePath, sheet, onReady }) {
    if (!whole.inspection.frames.length)
        throw new Error("The sprite has no frames.");
    requireTagNames(whole.inspection.tags);
    const tagged = whole.inspection.tags.length ? withoutLoose(whole) : null;
    const { inspection, anchors, events } = onlyTagged && tagged ? tagged : whole, frameNumbers = onlyTagged && tagged ? tagged.frameNumbers : whole.inspection.frames.map(({ frameNumber }) => frameNumber);
    const animations = (inspection.tags.length ? inspection.tags.map(({ name }) => name) : [null]).map((name) => {
        const playback = resolveAnimationPlayback(inspection, { tagName: name ?? undefined });
        return { name: name ?? "default", loop: playback.loopsContinuously, frameNumbers: playback.frameNumbers };
    });
    const layout = layOutSheet(inspection, { columns, spacing, scale });
    // Only the names: what the piece is about is not known here.
    const outsideProfile = profile ? checkAgainstProfile({ ...profile, factions: undefined, types: undefined, categories: undefined }, { assetId, subject: {}, width: inspection.width, height: inspection.height, frames: [], tags: [], anchors, events }).map(describeDeviation) : [];
    const loose = tagged?.loose ?? [], lost = onlyTagged ? whole.events.filter(({ frameNumber }) => loose.includes(frameNumber)) : [];
    const told = {
        frames: frameNumbers.length, columns: layout.columns, events: whole.events.filter((event) => !lost.includes(event)), outsideProfile,
        warnings: [...(loose.length && !onlyTagged ? [looseWarning(loose)] : []), ...lost.map(({ name, frameNumber }) => `The event '${name}' did not go, because frame ${frameNumber} is in no tag.`)],
    };
    let atlas;
    /** From the sheet that was just written, so that the atlas is about those pixels. */
    const describe = (png) => {
        if (atlas)
            return atlas;
        const image = decodePngBufferSync(fs.readFileSync(png));
        const built = buildAtlas({
            id, delivery, file: path.basename(files.png.path), image, scale, layout, durationsMs: inspection.frames.map(({ durationMs }) => durationMs), anchors, events, animations,
            readName: profile ? (name) => readTagName(profile, name) ?? { action: name, direction: null } : undefined,
        });
        const problems = atlasProblems(built, image);
        if (problems.length)
            throw new Error(`The atlas would be wrong, so nothing was written: ${problems.slice(0, 5).join(" ")}`);
        return atlas = built;
    };
    const [exported] = await exportFromEditor(dispatcher, [{ ...sheet({ frameNumbers, columns: layout.columns, spacing, scale }), target: files.png }], [
        { target: files.godot, text: ([png]) => godotSpriteFrames(describe(png), texturePath) },
        { target: files.atlas, text: ([png]) => writeAtlas(describe(png)) },
    ], onReady && ((exportedFiles, _results, texts) => onReady([...exportedFiles, ...texts], told)));
    return { ...told, exported };
}
const looseWarning = (loose) => `Frame${loose.length > 1 ? "s" : ""} ${listNumbers(loose)} ${loose.length > 1 ? "are" : "is"} in no animation, and went in the sheet. With onlyTagged, only the frames of the tags go.`;
//# sourceMappingURL=engineFiles.js.map