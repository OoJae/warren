import { defineConfig } from "vitest/config";

// The MCP server against a local gnodev that is already running with the
// Warren launched and seeded (node web/e2e/support/dev-node.ts). Set
// WARREN_RPC to it, e.g. http://127.0.0.1:34857. The suite refuses any
// non-local URL and never talks to Onyx or mainnet.
export default defineConfig({
  test: {
    include: ["test/integration/**/*.int.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
