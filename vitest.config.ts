import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "test/unit/**/*.test.ts",
      "test/integration/**/*.test.ts",
      "test/e2e/**/*.test.ts",
      "test/visual/**/*.test.ts",
    ],
    // Keeps the tests away from the access token and the work of whoever runs them.
    env: { ASEPRITE_TOOLSETS: "all", ASEPRITE_BRIDGE_TOKEN: "only-for-automated-tests-0123456789", ASEPRITE_MCP_WORK_DIR: "" },
    testTimeout: 15000,
    hookTimeout: 10000,
  },
});
