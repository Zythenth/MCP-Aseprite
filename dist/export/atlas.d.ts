import { z } from "zod";
import type { ImageBuffer } from "../image/png.js";
import type { Point } from "./anchors.js";
import type { RegionTrack } from "./regions.js";
import { type SheetLayout } from "./sheetLayout.js";
import type { TrimmedFrame } from "./trim.js";
export declare const DIRECTIONS: readonly ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export declare const ATLAS_FORMAT = "aseprite-mcp-atlas";
/** Changes when a program that reads the file would have to change. The second one is for frames that were cut, or with regions. */
export declare const ATLAS_VERSIONS: readonly [2, 3];
/** Everything that a game needs to cut and play the sheet. Every position is in pixels of the image. */
export declare const atlasSchema: z.ZodObject<{
    format: z.ZodLiteral<"aseprite-mcp-atlas">;
    formatVersion: z.ZodUnion<readonly [z.ZodLiteral<2>, z.ZodLiteral<3>]>;
    id: z.ZodString;
    delivery: z.ZodEnum<{
        draft: "draft";
        final: "final";
    }>;
    humanApproval: z.ZodOptional<z.ZodObject<{
        approvalId: z.ZodString;
        decision: z.ZodLiteral<"approved">;
        decidedAt: z.ZodString;
        contentHash: z.ZodString;
    }, z.core.$strict>>;
    image: z.ZodObject<{
        file: z.ZodString;
        width: z.ZodNumber;
        height: z.ZodNumber;
        pixels: z.ZodString;
    }, z.core.$strict>;
    scale: z.ZodNumber;
    canvas: z.ZodOptional<z.ZodObject<{
        width: z.ZodNumber;
        height: z.ZodNumber;
    }, z.core.$strict>>;
    anchors: z.ZodArray<z.ZodString>;
    frames: z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        offset: z.ZodOptional<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>;
        durationMs: z.ZodNumber;
        anchors: z.ZodRecord<z.ZodString, z.ZodNullable<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, z.core.$strict>>>;
        events: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            payload: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
    }, z.core.$strict>>;
    animations: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        action: z.ZodString;
        direction: z.ZodNullable<z.ZodEnum<{
            N: "N";
            NE: "NE";
            E: "E";
            SE: "SE";
            S: "S";
            SW: "SW";
            W: "W";
            NW: "NW";
        }>>;
        loop: z.ZodBoolean;
        frames: z.ZodArray<z.ZodNumber>;
    }, z.core.$strict>>;
    regions: z.ZodOptional<z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        frames: z.ZodArray<z.ZodNumber>;
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        margins: z.ZodNullable<z.ZodObject<{
            left: z.ZodNumber;
            top: z.ZodNumber;
            right: z.ZodNumber;
            bottom: z.ZodNumber;
        }, z.core.$strict>>;
    }, z.core.$strict>>>;
}, z.core.$strict>;
export type Atlas = z.infer<typeof atlasSchema>;
export declare function splitDirection(name: string): Pick<Atlas["animations"][number], "action" | "direction">;
export declare function hashImage(image: ImageBuffer): string;
export declare function buildAtlas(source: {
    id: string;
    delivery: Pick<Atlas, "delivery" | "humanApproval">;
    file: string;
    image: ImageBuffer;
    scale: number;
    layout: SheetLayout;
    durationsMs: readonly number[];
    anchors: ReadonlyArray<{
        name: string;
        positions: ReadonlyArray<Point | null>;
    }>;
    events: ReadonlyArray<{
        frameNumber: number;
        name: string;
        payload?: string;
    }>;
    animations: ReadonlyArray<{
        name: string;
        loop: boolean;
        frameNumbers: readonly number[];
    }>;
    regions?: readonly RegionTrack[];
    /** When the empty margins were cut. */
    trimmed?: readonly TrimmedFrame[];
    /** How the project names its tags. */
    readName?: (name: string) => ReturnType<typeof splitDirection>;
}): Atlas;
/** One line for each frame and each animation, so that a person can read it and a change shows up small. */
export declare function writeAtlas({ frames, animations, regions, ...head }: Atlas): string;
/** What is wrong with an atlas, each with the place in the file. With the image, it is also compared with the pixels. */
export declare function atlasProblems(value: unknown, image?: ImageBuffer): string[];
//# sourceMappingURL=atlas.d.ts.map