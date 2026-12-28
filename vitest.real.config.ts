import { defineConfig } from "vitest/config";

// Runs against a real Aseprite with the real Lua bridge. Requires ASEPRITE_BIN, and on Linux Xvfb.
// Without them every test is reported as skipped, never as passed.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/real/**/*.real.test.ts"],
    globalSetup: ["test/real/harness/setup.ts"],
    testTimeout: 90_000,
    hookTimeout: 60_000,
    pool: "forks",
    poolOptions: { forks: { maxForks: 3 } },
  },
});
