import type { z } from "zod";
export type Issue = z.core.$ZodIssue;
/** The library keeps the reasons of a union and of the name of a record inside of the issue. This brings them out. */
export declare function plainIssues(issues: readonly Issue[]): Issue[];
export declare function issueText({ message }: Issue): string;
//# sourceMappingURL=schemaIssues.d.ts.map