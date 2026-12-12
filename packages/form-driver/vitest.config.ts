import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // jsdom resolves styles slowly, and a saved Lever page renders a 3,301-option select.
    testTimeout: 30_000,
  },
});
