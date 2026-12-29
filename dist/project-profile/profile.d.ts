import { z } from "zod";
import { DIRECTIONS } from "../export/atlas.js";
export declare const PROFILE_FORMAT = 1;
export declare const profileSchema: z.ZodObject<{
    format: z.ZodLiteral<1>;
    project: z.ZodString;
    assetIdPattern: z.ZodOptional<z.ZodString>;
    tagName: z.ZodDefault<z.ZodString>;
    directionNames: z.ZodDefault<z.ZodRecord<z.ZodEnum<{
        N: "N";
        NE: "NE";
        E: "E";
        SE: "SE";
        S: "S";
        SW: "SW";
        W: "W";
        NW: "NW";
    }> & z.core.$partial, z.ZodString>>;
    noPartialAlpha: z.ZodDefault<z.ZodBoolean>;
    sharedColors: z.ZodDefault<z.ZodArray<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>>;
    factions: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
        colors: z.ZodOptional<z.ZodArray<z.ZodPipe<z.ZodString, z.ZodTransform<string, string>>>>;
    }, z.core.$strict>>>;
    types: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
        sizes: z.ZodOptional<z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>>;
        directions: z.ZodDefault<z.ZodArray<z.ZodEnum<{
            N: "N";
            NE: "NE";
            E: "E";
            SE: "SE";
            S: "S";
            SW: "SW";
            W: "W";
            NW: "NW";
        }>>>;
        frames: z.ZodOptional<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>;
        tiles: z.ZodDefault<z.ZodBoolean>;
        noPartialAlpha: z.ZodOptional<z.ZodBoolean>;
        actions: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodObject<{
            frames: z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>;
            directions: z.ZodOptional<z.ZodArray<z.ZodEnum<{
                N: "N";
                NE: "NE";
                E: "E";
                SE: "SE";
                S: "S";
                SW: "SW";
                W: "W";
                NW: "NW";
            }>>>;
            loop: z.ZodOptional<z.ZodBoolean>;
            events: z.ZodDefault<z.ZodArray<z.ZodString>>;
        }, z.core.$strict>>>;
        anchors: z.ZodDefault<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>>>;
    categories: z.ZodOptional<z.ZodArray<z.ZodString>>;
    anchorNames: z.ZodOptional<z.ZodArray<z.ZodString>>;
    eventNames: z.ZodOptional<z.ZodArray<z.ZodString>>;
    delivery: z.ZodOptional<z.ZodObject<{
        image: z.ZodString;
        atlas: z.ZodString;
        source: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type ProjectProfile = z.infer<typeof profileSchema>;
/** The file comes only from the environment, so no tool call can choose the rules that the art is compared with. */
export declare function loadProfile(raw?: string | undefined): ProjectProfile | null;
/** The action and the direction in the name of a tag, or null when it does not follow the profile. */
export declare function readTagName({ tagName, directionNames }: Pick<ProjectProfile, "tagName" | "directionNames">, name: string): {
    action: string;
    direction: (typeof DIRECTIONS)[number];
} | null;
//# sourceMappingURL=profile.d.ts.map