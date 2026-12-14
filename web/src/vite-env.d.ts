/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WARREN_NETWORK?: "onyx" | "mainnet" | "local" | "sandbox";
  /** The node's JSON-RPC; required for a sandbox build, whose /health and /faucet sit beside it. */
  readonly VITE_RPC_URL?: string;
  readonly VITE_GNOWEB_URL?: string;
  /** The same client built for Onyx, linked from a build whose network needs a wallet (config/site.ts). */
  readonly VITE_WARREN_TWIN_URL?: string;
  /** "1" lets an e2e build use the injected mock wallet (dev builds always may). */
  readonly VITE_WARREN_MOCK?: string;
  /** The ghost trial's account on this build's network; unset, the trial is off (src/config/networks.ts). */
  readonly VITE_WARREN_TRIAL_ADDRESS?: string;
  /** Its public key, base64 or gpub1…, while the chain has none for it. */
  readonly VITE_WARREN_TRIAL_PUBKEY?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
