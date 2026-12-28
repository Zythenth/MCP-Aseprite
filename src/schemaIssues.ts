import type { z } from "zod";

export type Issue = z.core.$ZodIssue;

/** The kinds of value that a union takes: the one that the input came closest to says what is wrong. */
function closest(kinds: readonly Issue[][]): Issue[] {
  const wrongKind = (issues: Issue[]): boolean => issues.some(({ code, path }) => code === "invalid_type" && path.length === 0);
  return [...kinds].sort((left, right) => Number(wrongKind(left)) - Number(wrongKind(right)) || left.length - right.length)[0] ?? [];
}

/** The library keeps the reasons of a union and of the name of a record inside of the issue. This brings them out. */
export function plainIssues(issues: readonly Issue[]): Issue[] {
  return issues.flatMap((issue): Issue[] => {
    const within = issue.code === "invalid_union" ? closest(issue.errors) : issue.code === "invalid_key" ? issue.issues : [];
    if (within.length === 0) return [issue];
    return plainIssues(within).map((inner) => ({ ...inner, path: [...issue.path, ...inner.path] }));
  });
}

export function issueText({ message }: Issue): string {
  return message.replace(/^Invalid input: (.*), received undefined$/, "it is missing ($1)");
}
