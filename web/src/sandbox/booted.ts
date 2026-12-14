// The sandbox's health at boot, read before anything else runs: config/
// networks.ts imports this module, so on a sandbox build every module that
// reads `network` waits here (a top-level await) until /health answers "up",
// and `network.chainId` is that answer's for the page's life. Other builds
// skip it: the condition is fixed at build time, and the await is not in
// their bundle.

import { bootSandbox } from "./boot.ts";
import type { SandboxHealth } from "./health.ts";

/**
 * Whether this is a sandbox build: fixed at build time, so code under it
 * (the banner, the faucet button, the 503 watch) is left out of other builds.
 */
export const SANDBOX_BUILD: boolean = import.meta.env.VITE_WARREN_NETWORK === "sandbox";

export const bootedSandbox: SandboxHealth | null =
  SANDBOX_BUILD && typeof document !== "undefined"
    ? await bootSandbox({ rpcUrl: import.meta.env.VITE_RPC_URL ?? "", root: document.getElementById("root") })
    : null;
