import { describe, expect, it } from "vitest";
import { z } from "zod";
import { issueText, plainIssues } from "../../src/schemaIssues.js";

describe("what is wrong with a value", () => {
  const said = (schema: z.ZodType, value: unknown): string[] => {
    const { error } = schema.safeParse(value);
    return plainIssues(error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issueText(issue)}`);
  };
  const place = z.union([z.number().int(), z.object({ from: z.number().int(), to: z.number().int() }).strict()]);

  it("is said in the place where it is, also inside of a choice and of a list with names", () => {
    expect(said(z.object({ place }), { place: { from: 1.5, to: 2 } })).toEqual(["place.from: Invalid input: expected int, received number"]);
    expect(said(z.object({ place }), { place: "3" })).toHaveLength(1);
    const names = z.record(z.string().regex(/^\w+$/, "Use only letters."), z.array(place));
    expect(said(names, { "a b": [], c: [{ from: 1 }] })).toEqual(["a b: Use only letters.", "c.0.to: it is missing (expected number)"]);
  });

  it("is nothing when all is right", () => { expect(said(place, 3)).toEqual([]); });
});
