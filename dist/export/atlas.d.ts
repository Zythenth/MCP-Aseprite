import { z } from "zod";
import type { ImageBuffer } from "../image/png.js";
import type { Point } from "./anchors.js";
import { type SheetLayout } from "./sheetLayout.js";
export declare const DIRECTIONS: readonly ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export declare const ATLAS_FORMAT = "aseprite-mcp-atlas";
/** Changes when a program that reads the file would have to change. */
export declare const ATLAS_VERSION = 2;
/** Everything that a game needs to cut and play the sheet. Every position is in pixels of the image. */
export declare const atlasSchema: z.ZodObject<{
    format: z.ZodLiteral<"aseprite-mcp-atlas">;
    formatVersion: z.ZodLiteral<2>;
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
    anchors: z.ZodArray<z.ZodString>;
    frames: z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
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
    /** How the project names its tags. */
    readName?: (name: string) => ReturnType<typeof splitDirection>;
}): Atlas;
/** One line for each frame and each animation, so that a person can read it and a change shows up small. */
export declare function writeAtlas({ frames, animations, ...head }: Atlas): string;
/** What is wrong with an atlas, each with the place in the file. With the image, it is also compared with the pixels. */
export declare function atlasProblems(value: unknown, image?: ImageBuffer): string[];
//# sourceMappingURL=atlas.d.ts.map