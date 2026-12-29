import { z } from "zod";
export declare const hexColor: () => z.ZodString;
/** Every tool that takes a layer takes any of these. */
export declare const layerName: (role?: string) => z.ZodString;
export declare const layerIndex: (role?: string) => z.ZodNumber;
export declare const frameEvent: () => z.ZodObject<{
    frameNumber: z.ZodNumber;
    name: z.ZodString;
    payload: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
export declare const frameDuration: (description?: string) => z.ZodNumber;
export interface CheckedInput {
    args: Record<string, unknown>;
    warnings: string[];
    problems: string[];
}
/** The strict schema of a tool, and the check that its arguments go through. */
export declare function toolParameters(shape: z.ZodRawShape): {
    schema: z.ZodObject<z.ZodRawShape>;
    check: (input: unknown) => Promise<CheckedInput>;
};
//# sourceMappingURL=parameters.d.ts.map