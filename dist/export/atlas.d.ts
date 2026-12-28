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
    delivery: z.ZodEnum<["draft", "final"]>;
    humanApproval: z.ZodOptional<z.ZodObject<{
        approvalId: z.ZodString;
        decision: z.ZodLiteral<"approved">;
        decidedAt: z.ZodString;
        contentHash: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        decision: "approved";
        approvalId: string;
        contentHash: string;
        decidedAt: string;
    }, {
        decision: "approved";
        approvalId: string;
        contentHash: string;
        decidedAt: string;
    }>>;
    image: z.ZodObject<{
        file: z.ZodString;
        width: z.ZodNumber;
        height: z.ZodNumber;
        pixels: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        file: string;
        width: number;
        height: number;
        pixels: string;
    }, {
        file: string;
        width: number;
        height: number;
        pixels: string;
    }>;
    scale: z.ZodNumber;
    anchors: z.ZodArray<z.ZodString, "many">;
    frames: z.ZodArray<z.ZodObject<{
        x: z.ZodNumber;
        y: z.ZodNumber;
        width: z.ZodNumber;
        height: z.ZodNumber;
        durationMs: z.ZodNumber;
        /** One entry for each name in `anchors`, and null where that point is not in the art. It is relative to the frame. */
        anchors: z.ZodRecord<z.ZodString, z.ZodNullable<z.ZodObject<{
            x: z.ZodNumber;
            y: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            x: number;
            y: number;
        }, {
            x: number;
            y: number;
        }>>>;
        events: z.ZodArray<z.ZodObject<{
            name: z.ZodString;
            payload: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            name: string;
            payload?: string | undefined;
        }, {
            name: string;
            payload?: string | undefined;
        }>, "many">;
    }, "strict", z.ZodTypeAny, {
        width: number;
        height: number;
        x: number;
        y: number;
        durationMs: number;
        events: {
            name: string;
            payload?: string | undefined;
        }[];
        anchors: Record<string, {
            x: number;
            y: number;
        } | null>;
    }, {
        width: number;
        height: number;
        x: number;
        y: number;
        durationMs: number;
        events: {
            name: string;
            payload?: string | undefined;
        }[];
        anchors: Record<string, {
            x: number;
            y: number;
        } | null>;
    }>, "many">;
    animations: z.ZodArray<z.ZodObject<{
        name: z.ZodString;
        /** The name without the direction. */
        action: z.ZodString;
        direction: z.ZodNullable<z.ZodEnum<["N", "NE", "E", "SE", "S", "SW", "W", "NW"]>>;
        loop: z.ZodBoolean;
        /** Positions in `frames`, from 0, in the order to play them. The same one may appear more than once. */
        frames: z.ZodArray<z.ZodNumber, "many">;
    }, "strict", z.ZodTypeAny, {
        frames: number[];
        name: string;
        direction: "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null;
        action: string;
        loop: boolean;
    }, {
        frames: number[];
        name: string;
        direction: "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null;
        action: string;
        loop: boolean;
    }>, "many">;
}, "strict", z.ZodTypeAny, {
    id: string;
    frames: {
        width: number;
        height: number;
        x: number;
        y: number;
        durationMs: number;
        events: {
            name: string;
            payload?: string | undefined;
        }[];
        anchors: Record<string, {
            x: number;
            y: number;
        } | null>;
    }[];
    format: "aseprite-mcp-atlas";
    scale: number;
    image: {
        file: string;
        width: number;
        height: number;
        pixels: string;
    };
    anchors: string[];
    formatVersion: 2;
    delivery: "draft" | "final";
    animations: {
        frames: number[];
        name: string;
        direction: "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null;
        action: string;
        loop: boolean;
    }[];
    humanApproval?: {
        decision: "approved";
        approvalId: string;
        contentHash: string;
        decidedAt: string;
    } | undefined;
}, {
    id: string;
    frames: {
        width: number;
        height: number;
        x: number;
        y: number;
        durationMs: number;
        events: {
            name: string;
            payload?: string | undefined;
        }[];
        anchors: Record<string, {
            x: number;
            y: number;
        } | null>;
    }[];
    format: "aseprite-mcp-atlas";
    scale: number;
    image: {
        file: string;
        width: number;
        height: number;
        pixels: string;
    };
    anchors: string[];
    formatVersion: 2;
    delivery: "draft" | "final";
    animations: {
        frames: number[];
        name: string;
        direction: "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW" | null;
        action: string;
        loop: boolean;
    }[];
    humanApproval?: {
        decision: "approved";
        approvalId: string;
        contentHash: string;
        decidedAt: string;
    } | undefined;
}>;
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