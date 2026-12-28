import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/visual/**/*.check.ts"],
    disableConsoleIntercept: true,
    testTimeout: 60000,
  },
});
