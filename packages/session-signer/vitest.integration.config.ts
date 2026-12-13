import { defineConfig } from "vitest/config";

// Integration tests against a local gnodev with the world realm (chain-id
// dev). The global setup starts gnodev on 127.0.0.1:29657 (web 9688) and
// stops it afterwards; set WARREN_RPC to use a node that is already running.
// They never talk to Onyx or mainnet.
export default defineConfig({
  test: {
    include: ["test/integration/**/*.int.ts"],
    globalSetup: ["test/integration/gnodev.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 240_000,
  },
});
