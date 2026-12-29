import { z } from "zod";
import { nameSchema } from "../../library/libraryConfig.js";
import { describeDeviation } from "../../project-profile/check.js";
import { loadProfile } from "../../project-profile/profile.js";
import { checkSprite } from "../projectProfile.js";
import { readFrames } from "./approval.js";
import { bridgeToolError } from "./common.js";
export function registerProjectProfileTools(server, dispatcher, configured = process.env.ASEPRITE_PROJECT_PROFILE) {
    if (!configured?.trim())
        return;
    server.tool("check_project_profile", "Compares the active sprite with the profile of the project: canvas size, colors of the faction pixel by pixel, tags and directions, number of frames, anchors, names and how tiles join. Says each difference with its frames, and changes nothing. With showRules it only gives the rules, to read before drawing.", {
        assetId: nameSchema.optional(),
        faction: nameSchema.optional(),
        type: nameSchema.optional(),
        category: nameSchema.optional(),
        animation: nameSchema.optional(),
        events: z.array(z.object({ frameNumber: z.number().int().positive().describe("Frame where it happens"), name: z.string().min(1).max(128) })).max(256).optional().describe("The ones you will export besides the ones of the tags. With none at all, events are not checked"),
        showRules: z.boolean().optional().default(false),
    }, async ({ assetId, events, showRules, ...subject }) => {
        try {
            const profile = loadProfile(configured);
            const answer = (body) => ({ content: [{ type: "text", text: JSON.stringify(body) }] });
            if (showRules) {
                const only = (record, name) => record && name !== undefined && Object.hasOwn(record, name) ? { [name]: record[name] } : record;
                return answer({ ...profile, factions: only(profile.factions, subject.faction), types: only(profile.types, subject.type) });
            }
            const inspection = await dispatcher.send("inspect_animation", {});
            const frames = (await readFrames(dispatcher, inspection, inspection.frames.map(({ frameNumber }) => frameNumber))).map(({ image }) => image);
            const deviations = await checkSprite(dispatcher, profile, { inspection, frames, assetId, subject, events });
            return answer({ success: true, follows: deviations.length === 0, deviations: deviations.map((one) => ({ rule: one.rule, says: describeDeviation(one), ...(one.pixels ? { pixels: one.pixels } : {}) })) });
        }
        catch (error) {
            return bridgeToolError(error);
        }
    });
}
//# sourceMappingURL=projectProfile.js.map