import { it } from "vitest";

/**
 * A test for a defect that still exists. It passes only while the case fails with the
 * expected message: a broken setup, another failure or the end of the defect all break it.
 */
export function knownDefect(name: string, symptom: string, run: () => Promise<void>): void {
  it(`${name} [known defect]`, async () => {
    let failure: unknown;
    try { await run(); } catch (error) { failure = error; }
    if (failure === undefined) throw new Error(`"${name}" passes now: replace knownDefect with it.`);
    if (!(failure instanceof Error) || failure.name !== "AssertionError" || !failure.message.includes(symptom)) throw failure;
  });
}

knownDefect.skipIf = (skip: boolean): typeof knownDefect =>
  (skip ? (name: string) => it.skip(`${name} [known defect]`, () => {}) : knownDefect) as typeof knownDefect;
