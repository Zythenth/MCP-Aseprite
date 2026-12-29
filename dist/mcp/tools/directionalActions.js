import { anchorPositions, isAnchor, isWritten, movedByHand, writePositions } from "../../export/anchors.js";
import { readSlices } from "../projectProfile.js";
import { z } from "zod";
import { decodeBridgeCanvas } from "../../image/bridgeCanvas.js";
import { buildClusterTween } from "../../image/pixelMotion.js";
import { analyzeAnimationTemporal } from "../../image/temporalAnalysisTask.js";
import { resolveAnimationPlayback } from "../animationSelection.js";
import { buildDirectionalActionPlan, directionsFor, evaluateMirrorability, MAX_DIRECTION_FRAMES } from "../directionalActions.js";
import { bridgeToolError, changedPixels, runTogether } from "./common.js";
import { holesWarning, proposalOr } from "./proposal.js";
const MAX_POSE_PIXELS_PER_LAYER = 100_000;
/** Eight directions come in one answer, so each one tells its worst findings, and says how many more there are. */
const MAX_FINDINGS_EACH = 8;
/** What was found in one direction, without the measures of every frame. What a rule cannot tell goes once for all, in `about`. */
function inBrief({ temporalHash, frameCount, totalDurationMs, averageFps, summary, findings, warnings }, about) {
    const worst = [...findings.filter(({ severity }) => severity === "warning"), ...findings.filter(({ severity }) => severity !== "warning")].slice(0, MAX_FINDINGS_EACH);
    for (const { ruleId, limitation } of worst)
        about[ruleId] ??= limitation;
    const { totalFindings, warningCount, infoCount, passedRules, flaggedRules } = summary, more = totalFindings - worst.length;
    return {
        temporalHash, frameCount, totalDurationMs, averageFps,
        summary: { totalFindings, warningCount, infoCount, passedRules, flaggedRules },
        findings: worst.map(({ ruleId, severity, affectedFrames, description, region }) => ({ ruleId, severity, affectedFrames, description, ...(region ? { region } : {}) })),
        ...(more > 0 ? { moreFindings: `${more} more. analyze_animation_temporal shows all of them, with this tag and the same contacts and pixels for each frame.` } : {}),
        warnings,
    };
}
/** Why a rule was not evaluated goes once when it is so in every direction, and otherwise stays with the ones where it is. */
function reasonsOnce(directions) {
    const same = (directions[0] ?? []).filter(({ rule, reason }) => directions.every((reasons) => reasons.some((other) => other.rule === rule && other.reason === reason)));
    return { shared: Object.fromEntries(same.map(({ rule, reason }) => [rule, reason])), each: directions.map((reasons) => reasons.filter(({ rule }) => !same.some((one) => one.rule === rule))) };
}
const actionSchema = z.enum(["walk", "run", "idle", "attack", "hit", "death", "dash", "cast", "interaction"]);
const actionInputSchema = {
    action: actionSchema,
    directions: z.union([z.literal(4), z.literal(8)]),
    frames: z.number().int().min(2).max(MAX_DIRECTION_FRAMES),
    fps: z.number().int().min(1).max(60),
    stridePx: z.number().int().min(0).max(64),
    style: z.string().min(1).max(512),
    tagPrefix: z.string().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/).optional(),
    attackKind: z.enum(["melee", "ranged"]).optional(),
    hitForcePx: z.number().int().min(0).max(64).optional(),
    damageType: z.string().min(1).max(128).optional(),
    deathStyle: z.enum(["forward", "backward", "disintegrate", "mechanical_explosion"]).optional(),
    interactionKind: z.enum(["pickup", "open", "press", "mine", "cut", "terminal", "talk"]).optional(),
    targetHeightPx: z.number().int().min(-4096).max(4096).optional(),
    targetOffsetX: z.number().int().min(-4096).max(4096).optional(),
    targetOffsetY: z.number().int().min(-4096).max(4096).optional(),
};
const contactSchema = z.object({
    tagName: z.string().min(1).max(128),
    id: z.string().min(1).max(128),
    positions: z.array(z.object({
        frameNumber: z.number().int().positive(),
        x: z.number().int().nonnegative(),
        y: z.number().int().nonnegative(),
    })).min(2).max(64),
    maxDisplacement: z.number().nonnegative().optional(),
});
const groundContactSchema = z.object({
    tagName: z.string().min(1).max(128),
    frameNumbers: z.array(z.number().int().positive()).min(1).max(MAX_DIRECTION_FRAMES),
    groundY: z.number().int().nonnegative(),
});
const armSwingSchema = z.object({
    tagName: z.string().min(1).max(128),
    axis: z.enum(["x", "y"]),
    leftHand: z.array(z.object({ frameNumber: z.number().int().positive(), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })).min(2).max(64),
    rightHand: z.array(z.object({ frameNumber: z.number().int().positive(), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })).min(2).max(64),
});
const keyPoseSchema = z.object({
    direction: z.enum(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]),
    frameNumbers: z.array(z.number().int().positive()).min(2).max(MAX_DIRECTION_FRAMES),
});
/** The names of the image layers by identifier, since two of them may have the same name. */
function imageLayerNames(layers) {
    return new Map(layers.flatMap((layer) => {
        if (layer.isGroup)
            return [...imageLayerNames(layer.children ?? [])];
        return layer.isImage ? [[layer.layerId, layer.name]] : [];
    }));
}
function validatePixelGrid(result, width, height, layerName) {
    if (!result || typeof result !== "object")
        throw new Error(`Aseprite did not return a pixel grid for layer '${layerName}'.`);
    const candidate = result;
    if (candidate.width !== width || candidate.height !== height || !Array.isArray(candidate.grid) || candidate.grid.length !== height) {
        throw new Error(`Aseprite returned an invalid canvas-sized pixel grid for layer '${layerName}'.`);
    }
    if (candidate.grid.some((row) => !Array.isArray(row) || row.length !== width || row.some((color) => typeof color !== "string"))) {
        throw new Error(`Aseprite returned an invalid pixel row for layer '${layerName}'.`);
    }
    return candidate.grid;
}
function newFrame(frameNumber, duration, copyFrom, mirror = false) {
    return { command: "create_frame", params: { afterFrame: frameNumber - 1, duration, copyFrom, keepTags: true, ...(mirror ? { mirror } : {}) } };
}
/** For a frame that is a copy of the one with `source`. */
function paintFrame(frameNumber, layerId, source, grid) {
    const pixels = changedPixels(source, grid);
    return pixels.length === 0 ? [] : [{ command: "set_pixels", params: { frameNumber, layerName: layerId, pixels } }];
}
function newTag(plan, name, frames) {
    const repeats = ["walk", "run", "idle"].includes(plan.action) ? 0 : 1;
    const events = plan.events.map(({ frameOffset, ...event }) => ({ ...event, frameNumber: frames[frameOffset] }));
    return { command: "create_tag", params: { name, fromFrame: frames[0], toFrame: frames.at(-1), direction: "forward", repeats, ...(events.length ? { events } : {}) } };
}
/**
 * An anchor with only a pivot is in one place for the whole sprite, so its positions are written, with the copies on the
 * other side. The ones that are already written go with the frames by themselves, in the bridge.
 */
function mirrorAnchors(anchors, { frames, width, from, to }) {
    const steps = [], notMirrored = [];
    for (const slice of anchors) {
        if (!movedByHand(slice) && slice.data?.trim() && isWritten(slice))
            continue;
        const before = anchorPositions(slice, frames), copies = before.slice(from - 1, to).map((at) => at && { x: width - 1 - at.x, y: at.y });
        if (copies.every((at, index) => at?.x === before[from - 1 + index]?.x))
            continue;
        if (movedByHand(slice) || slice.data?.trim() || anchors.filter(({ name }) => name === slice.name).length > 1)
            notMirrored.push(slice.name);
        else
            steps.push({ command: "update_slice", params: { name: slice.name, data: writePositions([...before.slice(0, to), ...copies, ...before.slice(to)]) } });
    }
    return { steps, notMirrored };
}
function keyPoseOutputIndices(keyPoseCount, frameCount) {
    if (keyPoseCount > frameCount)
        throw new Error(`Cannot place ${keyPoseCount} key poses into ${frameCount} output frames.`);
    const positions = Array.from({ length: keyPoseCount }, (_, index) => Math.round(index * (frameCount - 1) / (keyPoseCount - 1)));
    if (new Set(positions).size !== positions.length)
        throw new Error("Key poses collapse onto the same output frame; increase the requested frame count.");
    return positions;
}
async function inspect(dispatcher) {
    const result = await dispatcher.send("inspect_animation", {});
    const tags = Array.isArray(result.tags)
        ? result.tags
        : result.tags && typeof result.tags === "object" && Object.keys(result.tags).length === 0
            ? []
            : null;
    if (!Array.isArray(result.frames) || !tags || !Array.isArray(result.layers)) {
        throw new Error("Aseprite returned incomplete animation inspection data.");
    }
    return { ...result, tags };
}
function planFromArgs(args) {
    return buildDirectionalActionPlan(args);
}
function tagNamesMissing(inspection, names) {
    const present = new Set(inspection.tags.map((tag) => tag.name));
    return names.filter((name) => !present.has(name));
}
function ensureSourceFrame(inspection, frameNumber) {
    if (!inspection.frames.some((frame) => frame.frameNumber === frameNumber)) {
        throw new Error(`Source frame ${frameNumber} does not exist in the active sprite.`);
    }
}
function contactsForTag(contacts, tagName) {
    return contacts
        .filter((contact) => contact.tagName === tagName)
        .map(({ tagName: _tagName, ...contact }) => contact);
}
function groundContactsForTag(contacts, tagName) {
    return contacts.filter((contact) => contact.tagName === tagName);
}
function armSwingForTag(swings, tagName) {
    return swings.filter((swing) => swing.tagName === tagName);
}
function evaluateArmSwing(swing) {
    const leftByFrame = new Map(swing.leftHand.map((point) => [point.frameNumber, point]));
    const rightByFrame = new Map(swing.rightHand.map((point) => [point.frameNumber, point]));
    const frameNumbers = [...leftByFrame.keys()].filter((frameNumber) => rightByFrame.has(frameNumber)).sort((a, b) => a - b);
    let pairedSteps = 0;
    let oppositeSteps = 0;
    for (let index = 1; index < frameNumbers.length; index += 1) {
        const previous = frameNumbers[index - 1];
        const current = frameNumbers[index];
        const leftDelta = leftByFrame.get(current)[swing.axis] - leftByFrame.get(previous)[swing.axis];
        const rightDelta = rightByFrame.get(current)[swing.axis] - rightByFrame.get(previous)[swing.axis];
        if (leftDelta === 0 || rightDelta === 0)
            continue;
        pairedSteps += 1;
        if (leftDelta * rightDelta < 0)
            oppositeSteps += 1;
    }
    return {
        axis: swing.axis,
        pairedSteps,
        oppositeSteps,
        passed: pairedSteps > 0 && oppositeSteps > 0,
        reason: pairedSteps === 0
            ? "No paired non-zero hand motion was supplied on the selected axis."
            : oppositeSteps > 0
                ? "At least one paired hand-motion step is opposed."
                : "Both hands moved in the same direction on every measurable step.",
    };
}
export function registerDirectionalActionTools(server, dispatcher, state) {
    server.tool("plan_directional_animation", "Plans an action in 4 or 8 directions: walk, run, idle, attack, hit, death, dash, cast or interaction. It tells the tags, what each pose does, the timing, the events for the game and what to check. It paints nothing.", actionInputSchema, async (args) => {
        try {
            return { content: [{ type: "text", text: JSON.stringify({ success: true, plan: planFromArgs(args) }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("create_directional_animation_timeline", "Creates a complete 4- or 8-direction timeline from one base frame, with the timing, a tag for each direction, and the events of the action. The frames are copies: draw each pose in them, because the same pose over and over is no walk, run or attack.", { ...actionInputSchema, sourceFrame: z.number().int().positive() }, async (args) => {
        try {
            const plan = planFromArgs(args);
            const totalFrames = plan.tags.length * plan.framesPerDirection;
            const before = await inspect(dispatcher);
            ensureSourceFrame(before, args.sourceFrame);
            const conflicts = plan.tags.filter((tag) => before.tags.some((existing) => existing.name === tag.name));
            if (conflicts.length)
                throw new Error(`Refusing to overwrite existing tag '${conflicts[0].name}'. Choose another tagPrefix.`);
            const createdTags = [];
            // At the end, so that no frame or tag of the sprite changes place.
            let last = before.frames.length;
            const steps = [];
            for (const tag of plan.tags) {
                const frames = Array.from({ length: plan.framesPerDirection }, () => ++last);
                for (const frameNumber of frames)
                    steps.push(newFrame(frameNumber, plan.frameDurationMs, args.sourceFrame));
                steps.push(newTag(plan, tag.name, frames));
                createdTags.push({
                    direction: tag.direction,
                    name: tag.name,
                    fromFrame: frames[0],
                    toFrame: frames.at(-1),
                    events: plan.events.map((event) => ({ ...event, frameNumber: frames[event.frameOffset] })),
                });
            }
            await runTogether(dispatcher, "directional timeline", steps);
            const after = await inspect(dispatcher);
            const missing = tagNamesMissing(after, createdTags.map((tag) => tag.name));
            if (missing.length)
                throw new Error(`Aseprite did not retain created tag '${missing[0]}'.`);
            return { content: [{ type: "text", text: JSON.stringify({
                            success: true,
                            createdTags,
                            poseBaseFrame: args.sourceFrame,
                            copiedPoseSlots: totalFrames,
                            frameDurationMs: plan.frameDurationMs,
                            poseSequence: plan.poseSequence,
                            nextRequiredStep: "Replace each copied pose slot with its planned pixel-art pose, then call analyze_directional_animation with contact coordinates.",
                            qaChecks: plan.qaChecks,
                            revision: after.revision ?? state.getRevision(),
                        }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("generate_directional_animation_from_key_poses", "Makes a 4- or 8-direction action from two or more key poses that you drew for each direction, with in-betweens of the same colors, timing, tags and events. Look at every in-between afterwards: it is a proposal.", { ...actionInputSchema, keyPoses: z.array(keyPoseSchema).min(4).max(8) }, async (args) => {
        const proposed = [];
        try {
            const plan = planFromArgs(args);
            const expectedDirections = directionsFor(args.directions);
            const suppliedKeyPoses = new Map();
            for (const keyPose of args.keyPoses) {
                if (!expectedDirections.includes(keyPose.direction))
                    throw new Error(`Direction '${keyPose.direction}' is not available in ${args.directions}-direction mode.`);
                if (suppliedKeyPoses.has(keyPose.direction))
                    throw new Error(`Key poses for direction '${keyPose.direction}' were supplied more than once.`);
                if (keyPose.frameNumbers.length > args.frames)
                    throw new Error(`Direction '${keyPose.direction}' supplies more key poses than the requested ${args.frames} output frames.`);
                if (new Set(keyPose.frameNumbers).size !== keyPose.frameNumbers.length)
                    throw new Error(`Key poses for direction '${keyPose.direction}' must use distinct source frames.`);
                suppliedKeyPoses.set(keyPose.direction, [...keyPose.frameNumbers]);
            }
            for (const direction of expectedDirections) {
                if (!suppliedKeyPoses.has(direction))
                    throw new Error(`Missing artist-drawn key poses for direction '${direction}'.`);
            }
            const before = await inspect(dispatcher);
            const conflicts = plan.tags.filter((tag) => before.tags.some((existing) => existing.name === tag.name));
            if (conflicts.length)
                throw new Error(`Refusing to overwrite existing tag '${conflicts[0].name}'. Choose another tagPrefix.`);
            const existingFrames = new Set(before.frames.map((frame) => frame.frameNumber));
            for (const [direction, frameNumbers] of suppliedKeyPoses) {
                for (const frameNumber of frameNumbers) {
                    if (!existingFrames.has(frameNumber))
                        throw new Error(`Key pose frame ${frameNumber} for direction '${direction}' does not exist in the active sprite.`);
                }
            }
            if (before.width * before.height > MAX_POSE_PIXELS_PER_LAYER) {
                throw new Error(`Key-pose generation is limited to ${MAX_POSE_PIXELS_PER_LAYER.toLocaleString()} pixels per image layer.`);
            }
            const layerNames = imageLayerNames(before.layers);
            if (layerNames.size === 0)
                throw new Error("No image layers are available for key-pose generation.");
            const sourceGrids = new Map();
            for (const direction of expectedDirections) {
                const frames = suppliedKeyPoses.get(direction);
                const grids = await Promise.all(frames.map(async (frameNumber) => {
                    const pairs = await Promise.all([...layerNames].map(async ([layerId, name]) => {
                        const result = await dispatcher.send("get_pixel_grid", { frameNumber, layerName: layerId, format: "hex" });
                        return [layerId, validatePixelGrid(result, before.width, before.height, name)];
                    }));
                    return new Map(pairs);
                }));
                sourceGrids.set(direction, grids);
            }
            let last = before.frames.length;
            const steps = [];
            const generatedTags = [];
            const outputByDirection = new Map();
            for (const tag of plan.tags) {
                const frames = Array.from({ length: plan.framesPerDirection }, () => ++last);
                outputByDirection.set(tag.direction, frames);
            }
            const generatedInBetweens = [];
            for (const tag of plan.tags) {
                const frames = outputByDirection.get(tag.direction);
                const grids = sourceGrids.get(tag.direction);
                const keyPositions = keyPoseOutputIndices(grids.length, frames.length);
                for (let outputIndex = 0; outputIndex < frames.length; outputIndex += 1) {
                    const exactKeyIndex = keyPositions.indexOf(outputIndex);
                    const leftKeyIndex = exactKeyIndex >= 0 ? exactKeyIndex : keyPositions.findIndex((position) => position > outputIndex) - 1;
                    const rightKeyIndex = exactKeyIndex >= 0 ? exactKeyIndex : leftKeyIndex + 1;
                    const progress = exactKeyIndex >= 0 ? 0 : (outputIndex - keyPositions[leftKeyIndex]) / (keyPositions[rightKeyIndex] - keyPositions[leftKeyIndex]);
                    const layers = [];
                    let movedClusters = 0;
                    let unmatchedClusters = 0;
                    let newHoles = 0;
                    steps.push(newFrame(frames[outputIndex], plan.frameDurationMs, suppliedKeyPoses.get(tag.direction)[leftKeyIndex]));
                    for (const layerId of exactKeyIndex >= 0 ? [] : layerNames.keys()) {
                        const left = grids[leftKeyIndex].get(layerId);
                        const tween = buildClusterTween(left, grids[rightKeyIndex].get(layerId), progress, "ease_in_out");
                        movedClusters += tween.movedClusters;
                        unmatchedClusters += tween.unmatchedClusters;
                        newHoles += tween.newHoles;
                        steps.push(...paintFrame(frames[outputIndex], layerId, left, tween.grid));
                        layers.push(tween.grid);
                    }
                    if (layers.length > 0)
                        proposed.push({ frameNumber: frames[outputIndex], layers, newHoles });
                    if (exactKeyIndex < 0) {
                        generatedInBetweens.push({
                            direction: tag.direction,
                            frameNumber: frames[outputIndex],
                            betweenKeyPoseIndices: [leftKeyIndex, rightKeyIndex],
                            movedClusters,
                            unmatchedClusters,
                            newHoles,
                        });
                    }
                }
                steps.push(newTag(plan, tag.name, frames));
                generatedTags.push({
                    direction: tag.direction,
                    name: tag.name,
                    fromFrame: frames[0],
                    toFrame: frames.at(-1),
                    events: plan.events.map((event) => ({ ...event, frameNumber: frames[event.frameOffset] })),
                });
            }
            await runTogether(dispatcher, "directional animation", steps);
            const after = await inspect(dispatcher);
            const missing = tagNamesMissing(after, generatedTags.map((tag) => tag.name));
            if (missing.length)
                throw new Error(`Aseprite did not retain generated tag '${missing[0]}'.`);
            return { content: [{ type: "text", text: JSON.stringify({
                            success: true,
                            action: plan.action,
                            generatedTags,
                            sourceKeyPoses: Object.fromEntries([...suppliedKeyPoses.entries()]),
                            generatedInBetweens,
                            warnings: holesWarning(generatedInBetweens),
                            frameDurationMs: plan.frameDurationMs,
                            algorithm: "same-color 4-connected cluster interpolation with crisp half-way shape handoff",
                            reviewRequired: true,
                            nextRequiredStep: "Inspect every generated in-between and all key poses, then call analyze_directional_animation with exact contact and hand tracks.",
                            qaChecks: plan.qaChecks,
                            revision: after.revision ?? state.getRevision(),
                        }) }] };
        }
        catch (error) {
            return proposalOr(error, proposed, "Make the frames and tags with create_directional_animation_timeline, and then paint each pose a part at a time, with observe_painting and paint_intervention.");
        }
    });
    server.tool("analyze_directional_animation", "Checks every direction of an action: tags, timing, equal frames, bounds, jitter, palette, loop seams and the foot contacts that you give. What only the eye can tell, such as anatomy or the hand of a weapon, is listed apart.", {
        ...actionInputSchema,
        contacts: z.array(contactSchema).max(128).default([]),
        groundContacts: z.array(groundContactSchema).max(32).default([]),
        armSwings: z.array(armSwingSchema).max(32).default([]),
        maxVerticalBobPx: z.number().int().min(0).max(64).optional(),
        walkReference: z.object({ fps: z.number().int().min(1).max(60), stridePx: z.number().int().min(0).max(64) }).optional(),
        walkContactFrameCount: z.number().int().positive().max(24).optional(),
        pxPerFrame: z.number().int().min(0).max(256).optional().describe("Pixels the game moves the unit on each frame. Needed to judge whether planted feet slide in the E and W views"),
    }, async (args) => {
        try {
            const plan = planFromArgs(args);
            const inspection = await inspect(dispatcher);
            const missing = tagNamesMissing(inspection, plan.tags.map((tag) => tag.name));
            if (missing.length)
                throw new Error(`Missing required directional tag '${missing[0]}'.`);
            const perDirection = [], skipped = [], about = {};
            for (const tag of plan.tags) {
                const playback = resolveAnimationPlayback(inspection, { tagName: tag.name });
                const frames = await Promise.all(playback.frameNumbers.map(async (frameNumber) => {
                    const canvas = await dispatcher.send("get_canvas", { frameNumber: frameNumber });
                    return decodeBridgeCanvas(canvas);
                }));
                const contacts = contactsForTag(args.contacts, tag.name);
                const temporal = await analyzeAnimationTemporal({
                    width: inspection.width,
                    height: inspection.height,
                    playback,
                    frameBuffers: frames,
                    inspectionLayers: inspection.layers,
                    contactPoints: contacts.length ? contacts : undefined,
                    // Seen from the front, the back or a corner, a planted foot has no simple sideways speed.
                    locomotion: args.pxPerFrame !== undefined && (plan.action === "walk" || plan.action === "run") && (tag.direction === "E" || tag.direction === "W")
                        ? { kind: "in_place", stridePx: args.pxPerFrame, facing: tag.direction === "E" ? "right" : "left" }
                        : undefined,
                    thresholds: { checkLoopContinuity: plan.action === "walk" || plan.action === "run" || plan.action === "idle" },
                });
                skipped.push(temporal.summary.notEvaluatedRules);
                const groundChecks = groundContactsForTag(args.groundContacts, tag.name).flatMap((groundContact) => groundContact.frameNumbers.map((frameNumber) => {
                    const metric = temporal.metrics.perFrameMetrics.find((candidate) => candidate.frameNumber === frameNumber);
                    const actualGroundY = metric?.bounds ? metric.bounds.y + metric.bounds.height - 1 : null;
                    return {
                        frameNumber,
                        expectedGroundY: groundContact.groundY,
                        actualGroundY,
                        passed: actualGroundY === groundContact.groundY,
                    };
                }));
                const runContactComparison = plan.action !== "run"
                    ? null
                    : args.walkContactFrameCount === undefined
                        ? { status: "not_evaluated", reason: "walkContactFrameCount is required to compare grounded contact duration." }
                        : {
                            status: groundChecks.filter((check) => check.passed).length < args.walkContactFrameCount ? "pass" : "fail",
                            runContactFrameCount: groundChecks.filter((check) => check.passed).length,
                            walkContactFrameCount: args.walkContactFrameCount,
                            reason: groundChecks.filter((check) => check.passed).length < args.walkContactFrameCount
                                ? "The supplied run contact frames are fewer than the walk reference."
                                : "A run must have fewer supplied grounded contact frames than the walk reference.",
                        };
                const armSwingChecks = armSwingForTag(args.armSwings, tag.name).map(evaluateArmSwing);
                const centers = temporal.metrics.perFrameMetrics.map((metric) => metric.visualCenter?.y).filter((center) => center !== null);
                const verticalBobPx = centers.length ? Number((Math.max(...centers) - Math.min(...centers)).toFixed(2)) : null;
                perDirection.push({
                    direction: tag.direction,
                    tagName: tag.name,
                    contactsEvaluated: contacts.map((contact) => contact.id),
                    contactQa: contacts.length ? "evaluated" : "not_evaluated_without_exact_contact_coordinates",
                    groundContactQa: groundChecks.length ? groundChecks : "not_evaluated_without_ground_contact_frames",
                    runContactComparison,
                    armSwingQa: armSwingChecks.length ? armSwingChecks : "not_evaluated_without_explicit_left_and_right_hand_tracks",
                    verticalBob: {
                        pixels: verticalBobPx,
                        maximumAllowedPixels: args.maxVerticalBobPx ?? null,
                        passed: verticalBobPx === null || args.maxVerticalBobPx === undefined ? null : verticalBobPx <= args.maxVerticalBobPx,
                    },
                    temporal: inBrief(temporal, about),
                });
            }
            const { shared, each } = reasonsOnce(skipped);
            perDirection.forEach((direction, index) => { if (each[index].length)
                direction.notEvaluatedHere = each[index]; });
            const runComparison = plan.action !== "run"
                ? null
                : !args.walkReference
                    ? { status: "not_evaluated", reason: "walkReference is required to compare running against walking." }
                    : {
                        status: args.fps > args.walkReference.fps && args.stridePx > args.walkReference.stridePx ? "pass" : "fail",
                        runFps: args.fps,
                        walkFps: args.walkReference.fps,
                        runStridePx: args.stridePx,
                        walkStridePx: args.walkReference.stridePx,
                        reason: args.fps > args.walkReference.fps && args.stridePx > args.walkReference.stridePx
                            ? "Configured run timing and stride exceed the supplied walk reference."
                            : "A run must use both faster timing and a larger stride than the supplied walk reference.",
                    };
            return { content: [{ type: "text", text: JSON.stringify({
                            success: true,
                            action: plan.action,
                            perDirection,
                            aboutRules: about,
                            notEvaluatedInAnyDirection: shared,
                            runComparison,
                            visualChecksStillRequired: plan.manualChecks,
                            qaChecks: plan.qaChecks,
                        }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
    server.tool("assess_directional_mirroring", "Says whether a side may be the mirror of the other, from what you declare: a weapon in one hand, text, scars, light or equipment on one side forbid it. Look at the art first: pixels do not tell these things.", {
        hasHandedWeapon: z.boolean().optional(),
        hasReadableText: z.boolean().optional(),
        hasAsymmetricScars: z.boolean().optional(),
        hasAsymmetricLighting: z.boolean().optional(),
        hasAsymmetricEquipment: z.boolean().optional(),
        declaredNonMirrorable: z.boolean().optional(),
    }, async (args) => ({ content: [{ type: "text", text: JSON.stringify({ success: true, decision: evaluateMirrorability(args) }) }] }));
    server.tool("mirror_directional_animation", "Makes a new tag, after the source one, with its frames mirrored in every layer, its events, and its anchors on the other side. An anchor that a person moved by hand stays where it is, and the answer says so. It refuses art that you declare to be different on each side.", {
        sourceTagName: z.string().min(1).max(128),
        targetTagName: z.string().min(1).max(128),
        confirm: z.literal(true),
        hasHandedWeapon: z.boolean().optional(),
        hasReadableText: z.boolean().optional(),
        hasAsymmetricScars: z.boolean().optional(),
        hasAsymmetricLighting: z.boolean().optional(),
        hasAsymmetricEquipment: z.boolean().optional(),
        declaredNonMirrorable: z.boolean().optional(),
    }, async (args) => {
        try {
            const decision = evaluateMirrorability(args);
            if (!decision.mirrorable)
                throw new Error(`Mirroring blocked: ${decision.blockingReasons.join(" ")}`);
            const before = await inspect(dispatcher);
            if (before.tags.some((tag) => tag.name === args.targetTagName))
                throw new Error(`Refusing to overwrite existing tag '${args.targetTagName}'.`);
            const sourceTag = before.tags.find((tag) => tag.name === args.sourceTagName);
            if (!sourceTag)
                throw new Error(`Source tag '${args.sourceTagName}' was not found.`);
            const layerNames = imageLayerNames(before.layers);
            if (layerNames.size === 0)
                throw new Error("No image layers are available to mirror.");
            const sourceFrames = before.frames.filter((frame) => frame.frameNumber >= sourceTag.from && frame.frameNumber <= sourceTag.to);
            const targetFrames = sourceFrames.map((_, index) => sourceTag.to + 1 + index);
            const slices = await readSlices(dispatcher);
            const { steps, notMirrored } = mirrorAnchors(slices.filter(isAnchor), { frames: before.frames.length, width: before.width, from: sourceTag.from, to: sourceTag.to });
            await runTogether(dispatcher, "mirrored animation", [
                ...sourceFrames.map((frame, index) => newFrame(targetFrames[index], frame.durationMs, frame.frameNumber, true)),
                { command: "create_tag", params: {
                        name: args.targetTagName, fromFrame: targetFrames[0], toFrame: targetFrames.at(-1), direction: sourceTag.direction, repeats: sourceTag.repeats,
                        ...(sourceTag.events?.length ? { events: sourceTag.events.map((event) => ({ ...event, frameNumber: event.frameNumber + targetFrames.length })) } : {}),
                    } },
                ...steps,
            ]);
            const after = await inspect(dispatcher);
            if (!after.tags.some((tag) => tag.name === args.targetTagName))
                throw new Error(`Aseprite did not retain mirror tag '${args.targetTagName}'.`);
            const sourceTagAfter = after.tags.find((tag) => tag.name === args.sourceTagName);
            if (!sourceTagAfter)
                throw new Error(`Aseprite did not retain source tag '${args.sourceTagName}' while mirroring.`);
            return { content: [{ type: "text", text: JSON.stringify({
                            success: true,
                            sourceTagName: args.sourceTagName,
                            targetTagName: args.targetTagName,
                            sourceFrames: sourceFrames.map((frame) => frame.frameNumber),
                            sourceTagAfter: { fromFrame: sourceTagAfter.from, toFrame: sourceTagAfter.to },
                            targetFrames,
                            mirroredLayers: [...layerNames.values()],
                            mirrorability: decision,
                            ...(notMirrored.length ? { warnings: [`These anchors are on the same side as in the source, in frames ${targetFrames[0]} to ${targetFrames.at(-1)}, because a script cannot move them: ${notMirrored.join(", ")}. Move them by hand in Aseprite, or clear what is in their data and write the positions there.`] } : {}),
                            revision: after.revision ?? state.getRevision(),
                        }) }] };
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=directionalActions.js.map