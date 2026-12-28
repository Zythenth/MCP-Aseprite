/**
 * The only color format of the bridge and of every tool. It is published in the tool
 * schemas, where a regular expression has no flags.
 */
export declare const HEX_COLOR: RegExp;
/** Closest known name, when the typed one is a likely slip. */
export declare function closestName(name: string, known: readonly string[]): string | undefined;
/** Problems found in the parameters of a known command. Unknown commands are left to the bridge. */
export declare function checkCommandParams(command: string, params: Record<string, unknown>): string[];
/** Problems found in the result of a known command. */
export declare function checkCommandResult(command: string, result: unknown): string[];
//# sourceMappingURL=validate.d.ts.map