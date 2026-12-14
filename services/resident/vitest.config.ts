import { defineConfig } from "vitest/config";

// Some tests run the loop through a whole simulated day: a few seconds each.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], environment: "node", testTimeout: 60_000 } });
