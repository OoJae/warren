/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WARREN_NETWORK?: "onyx" | "mainnet" | "local";
  readonly VITE_RPC_URL?: string;
  readonly VITE_GNOWEB_URL?: string;
  /** "1" lets an e2e build use the injected mock wallet (dev builds always may). */
  readonly VITE_WARREN_MOCK?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
