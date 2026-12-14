import { defineConfig, devices } from "@playwright/test";
import { TRIAL_ADDRESS, TRIAL_PUBKEY } from "./e2e/support/trial.ts";

// E2E against a local gnodev (started and seeded by the global setup) and the
// Vite dev server, pointed at it. Ports: WARREN_E2E_RPC_PORT / _WEB_PORT for
// the node, WARREN_APP_PORT for the app. A second dev server on
// WARREN_TRIAL_APP_PORT is the same app built with a ghost-trial account
// (the one the global setup funds, e2e/support/trial.ts); only trial.spec.ts
// uses it, so every other spec runs the app as it is with no trial account.
const rpcPort = process.env["WARREN_E2E_RPC_PORT"] ?? "29757";
const webPort = process.env["WARREN_E2E_WEB_PORT"] ?? "9788";
const appPort = process.env["WARREN_APP_PORT"] ?? "5181";
const trialAppPort = process.env["WARREN_TRIAL_APP_PORT"] ?? "5191";

const app = (port: string, reuse: boolean, more: Record<string, string> = {}) => ({
  command: `npx vite --port ${port} --strictPort`,
  url: `http://127.0.0.1:${port}`,
  reuseExistingServer: reuse,
  timeout: 60_000,
  env: {
    VITE_WARREN_NETWORK: "local",
    VITE_RPC_URL: `http://127.0.0.1:${rpcPort}`,
    VITE_GNOWEB_URL: `http://127.0.0.1:${webPort}`,
    WARREN_APP_PORT: port,
    ...more,
  },
});

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  globalSetup: "./e2e/support/global-setup.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${appPort}`,
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
  },
  webServer: [
    app(appPort, true),
    // never reused: a server already on this port could be any build, and the trial specs would test it unawares
    app(trialAppPort, false, { VITE_WARREN_TRIAL_ADDRESS: TRIAL_ADDRESS, VITE_WARREN_TRIAL_PUBKEY: TRIAL_PUBKEY, WARREN_VITE_CACHE_DIR: "node_modules/.vite-trial" }),
  ],
});

// The testnet twin's address in the app above, linked only where play needs a
// wallet (e2e/visitor.spec.ts opens ?net=mainnet). Playwright hands its own
// environment to the dev server, under webServer.env.
process.env["VITE_WARREN_TWIN_URL"] = "https://twin.invalid/";
