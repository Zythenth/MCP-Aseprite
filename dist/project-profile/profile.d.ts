import { z } from "zod";
import { DIRECTIONS } from "../export/atlas.js";
export declare const PROFILE_FORMAT = 1;
export declare const profileSchema: z.ZodEffects<z.ZodObject<{
    format: z.ZodLiteral<1>;
    project: z.ZodEffects<z.ZodString, string, string>;
    assetIdPattern: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    /** How a tag is named. Fields: {action} and {direction}. */
    tagName: z.ZodDefault<z.ZodString>;
    /** Other names for the directions, such as { "N": "north" }. */
    directionNames: z.ZodDefault<z.ZodRecord<z.ZodEnum<["N", "NE", "E", "SE", "S", "SW", "W", "NW"]>, z.ZodEffects<z.ZodString, string, string>>>;
    /** With this, a pixel is either opaque or not there. */
    noPartialAlpha: z.ZodDefault<z.ZodBoolean>;
    /** Colors that any piece may use. */
    sharedColors: z.ZodDefault<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    /** Without colors, the pieces of the faction may use any color. */
    factions: z.ZodOptional<z.ZodRecord<z.ZodEffects<z.ZodString, string, string>, z.ZodObject<{
        colors: z.ZodOptional<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    }, "strict", z.ZodTypeAny, {
        colors?: string[] | undefined;
    }, {
        colors?: string[] | undefined;
    }>>>;
    types: z.ZodOptional<z.ZodRecord<z.ZodEffects<z.ZodString, string, string>, z.ZodObject<{
        /** Sizes of the canvas, as [width, height]. */
        sizes: z.ZodOptional<z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>, "many">>;
        /** Every action has a tag for each one of these. Empty: the tag is the name of the action. */
        directions: z.ZodDefault<z.ZodArray<z.ZodEnum<["N", "NE", "E", "SE", "S", "SW", "W", "NW"]>, "many">>;
        /** Tags of other actions are pointed out. Without this list, any action is fine. */
        actions: z.ZodOptional<z.ZodRecord<z.ZodEffects<z.ZodString, string, string>, z.ZodObject<{
            /** How many frames each direction may have. */
            frames: z.ZodEffects<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>, [number, number], [number, number]>;
            /** Whether it goes on repeating. Without it, both are fine. */
            loop: z.ZodOptional<z.ZodBoolean>;
            /** Events that some frame of every direction must have. */
            events: z.ZodDefault<z.ZodArray<z.ZodString, "many">>;
        }, "strict", z.ZodTypeAny, {
            frames: [number, number];
            events: string[];
            loop?: boolean | undefined;
        }, {
            frames: [number, number];
            loop?: boolean | undefined;
            events?: string[] | undefined;
        }>>>;
        /** Anchors that every frame must have. */
        anchors: z.ZodDefault<z.ZodArray<z.ZodString, "many">>;
    }, "strict", z.ZodTypeAny, {
        anchors: string[];
        directions: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[];
        sizes?: [number, number][] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            events: string[];
            loop?: boolean | undefined;
        }> | undefined;
    }, {
        sizes?: [number, number][] | undefined;
        anchors?: string[] | undefined;
        directions?: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            loop?: boolean | undefined;
            events?: string[] | undefined;
        }> | undefined;
    }>>>;
    categories: z.ZodOptional<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    /** Every anchor and event that may exist. Others are pointed out. */
    anchorNames: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    eventNames: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    /** Where the approved art goes, in the folder of the project. Without it, it stays in the library. */
    delivery: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        image: z.ZodEffects<z.ZodString, string, string>;
        atlas: z.ZodEffects<z.ZodString, string, string>;
        source: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        image: string;
        atlas: string;
        source?: string | undefined;
    }, {
        image: string;
        atlas: string;
        source?: string | undefined;
    }>, {
        image: string;
        atlas: string;
        source?: string | undefined;
    }, {
        image: string;
        atlas: string;
        source?: string | undefined;
    }>>;
}, "strict", z.ZodTypeAny, {
    format: 1;
    tagName: string;
    project: string;
    directionNames: Partial<Record<"N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW", string>>;
    noPartialAlpha: boolean;
    sharedColors: string[];
    assetIdPattern?: string | undefined;
    delivery?: {
        image: string;
        atlas: string;
        source?: string | undefined;
    } | undefined;
    factions?: Record<string, {
        colors?: string[] | undefined;
    }> | undefined;
    types?: Record<string, {
        anchors: string[];
        directions: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[];
        sizes?: [number, number][] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            events: string[];
            loop?: boolean | undefined;
        }> | undefined;
    }> | undefined;
    categories?: string[] | undefined;
    anchorNames?: string[] | undefined;
    eventNames?: string[] | undefined;
}, {
    format: 1;
    project: string;
    tagName?: string | undefined;
    assetIdPattern?: string | undefined;
    delivery?: {
        image: string;
        atlas: string;
        source?: string | undefined;
    } | undefined;
    directionNames?: Partial<Record<"N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW", string>> | undefined;
    noPartialAlpha?: boolean | undefined;
    sharedColors?: string[] | undefined;
    factions?: Record<string, {
        colors?: string[] | undefined;
    }> | undefined;
    types?: Record<string, {
        sizes?: [number, number][] | undefined;
        anchors?: string[] | undefined;
        directions?: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            loop?: boolean | undefined;
            events?: string[] | undefined;
        }> | undefined;
    }> | undefined;
    categories?: string[] | undefined;
    anchorNames?: string[] | undefined;
    eventNames?: string[] | undefined;
}>, {
    format: 1;
    tagName: string;
    project: string;
    directionNames: Partial<Record<"N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW", string>>;
    noPartialAlpha: boolean;
    sharedColors: string[];
    assetIdPattern?: string | undefined;
    delivery?: {
        image: string;
        atlas: string;
        source?: string | undefined;
    } | undefined;
    factions?: Record<string, {
        colors?: string[] | undefined;
    }> | undefined;
    types?: Record<string, {
        anchors: string[];
        directions: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[];
        sizes?: [number, number][] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            events: string[];
            loop?: boolean | undefined;
        }> | undefined;
    }> | undefined;
    categories?: string[] | undefined;
    anchorNames?: string[] | undefined;
    eventNames?: string[] | undefined;
}, {
    format: 1;
    project: string;
    tagName?: string | undefined;
    assetIdPattern?: string | undefined;
    delivery?: {
        image: string;
        atlas: string;
        source?: string | undefined;
    } | undefined;
    directionNames?: Partial<Record<"N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW", string>> | undefined;
    noPartialAlpha?: boolean | undefined;
    sharedColors?: string[] | undefined;
    factions?: Record<string, {
        colors?: string[] | undefined;
    }> | undefined;
    types?: Record<string, {
        sizes?: [number, number][] | undefined;
        anchors?: string[] | undefined;
        directions?: ("N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW")[] | undefined;
        actions?: Record<string, {
            frames: [number, number];
            loop?: boolean | undefined;
            events?: string[] | undefined;
        }> | undefined;
    }> | undefined;
    categories?: string[] | undefined;
    anchorNames?: string[] | undefined;
    eventNames?: string[] | undefined;
}>;
export type ProjectProfile = z.infer<typeof profileSchema>;
/** The file comes only from the environment, so no tool call can choose the rules that the art is compared with. */
export declare function loadProfile(raw?: string | undefined): ProjectProfile | null;
/** The action and the direction in the name of a tag, or null when it does not follow the profile. */
export declare function readTagName({ tagName, directionNames }: Pick<ProjectProfile, "tagName" | "directionNames">, name: string): {
    action: string;
    direction: (typeof DIRECTIONS)[number];
} | null;
//# sourceMappingURL=profile.d.ts.map