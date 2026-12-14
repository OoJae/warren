// The networks Warren knows (docs/design-web.md §3.3). The build picks one
// with VITE_WARREN_NETWORK; dev builds also accept ?net=local|onyx|mainnet.

export const WORLD_PATH = "gno.land/r/nym-warren001/world/v1" as const;
export const MAX_DEPOSIT = "500000ugnot";

export type NetworkKey = "onyx" | "mainnet" | "local";

export interface Network {
  readonly key: NetworkKey;
  readonly chainId: string;
  readonly label: string;
  readonly shortLabel: string;
  /** JSON-RPC over HTTP POST */
  readonly rpcUrl: string;
  /** links only: $source, ghost pages, journeys */
  readonly gnowebUrl: string;
  readonly indexerUrl: string | null;
  readonly faucetUrl: string | null;
  /** the package review board (GPAS) where new code is parked for review; linked, never fetched (it sends no CORS headers) */
  readonly gpasUrl: string | null;
  readonly worldPath: typeof WORLD_PATH;
  /** burner (play without a wallet) allowed */
  readonly instantPlay: boolean;
  /**
   * The ghost trial's account (VITE_WARREN_TRIAL_ADDRESS): a plain funded
   * account that never signs and never joins, as which a ghost's commands are
   * simulated (src/play/trial.ts). null turns the trial off.
   */
  readonly trialAddress: string | null;
  /**
   * Its public key (VITE_WARREN_TRIAL_PUBKEY: base64 of the 33 bytes, or
   * gnokey's gpub1…). Needed only while the chain has none for the account,
   * which is until it has signed something.
   */
  readonly trialPubKey: string | null;
}

export const ONYX: Network = {
  key: "onyx",
  chainId: "onyx-1",
  label: "Onyx testnet",
  shortLabel: "Onyx",
  rpcUrl: "https://rpc.onyx.testnets.gno.land:443",
  gnowebUrl: "https://onyx.testnets.gno.land",
  indexerUrl: "https://indexer.onyx.testnets.gno.land/graphql/query",
  faucetUrl: "https://faucet.gno.land",
  gpasUrl: "https://gpas.onyx.testnets.gno.land",
  worldPath: WORLD_PATH,
  instantPlay: true,
  trialAddress: null,
  trialPubKey: null,
};

/** gno.land itself: real GNOT, so no burners (a throwaway key is for free testnet GNOT only). */
export const MAINNET: Network = {
  key: "mainnet",
  chainId: "gnoland-1",
  label: "gno.land mainnet",
  shortLabel: "Mainnet",
  rpcUrl: "https://rpc.gno.land:443",
  gnowebUrl: "https://gno.land",
  indexerUrl: "https://indexer.gno.land/graphql/query",
  faucetUrl: null,
  gpasUrl: "https://gpas.gno.land",
  worldPath: WORLD_PATH,
  instantPlay: false,
  trialAddress: null,
  trialPubKey: null,
};

export const LOCAL: Network = {
  key: "local",
  chainId: "dev",
  label: "Local dev",
  shortLabel: "Local",
  rpcUrl: "http://127.0.0.1:26657",
  gnowebUrl: "http://127.0.0.1:8888",
  indexerUrl: null,
  faucetUrl: null,
  gpasUrl: null,
  worldPath: WORLD_PATH,
  instantPlay: true,
  trialAddress: null,
  trialPubKey: null,
};

/** VITE_WARREN_TRIAL_ADDRESS when it is a well-formed address, else null (the trial is off). */
export function trialAddressOf(v: string | undefined): string | null {
  return v !== undefined && /^g1[02-9ac-hj-np-z]{38}$/u.test(v) ? v : null;
}

function pick(): Network {
  const env = import.meta.env;
  const built: NetworkKey = env.VITE_WARREN_NETWORK ?? (env.DEV ? "local" : "onyx");
  let key = built;
  if (env.DEV && typeof location !== "undefined") {
    const q = new URLSearchParams(location.search).get("net");
    if (q === "local" || q === "onyx" || q === "mainnet") key = q;
  }
  const base = key === "local" ? LOCAL : key === "mainnet" ? MAINNET : ONYX;
  // The trial account belongs to the build's network (a dev page switched with ?net= has none). A malformed
  // address turns the trial off; the trial checks the public key against it before its first command.
  const trialAddress = key === built ? trialAddressOf(env.VITE_WARREN_TRIAL_ADDRESS) : null;
  return {
    ...base,
    rpcUrl: env.VITE_RPC_URL ?? base.rpcUrl,
    gnowebUrl: env.VITE_GNOWEB_URL ?? base.gnowebUrl,
    trialAddress,
    trialPubKey: trialAddress === null ? null : (env.VITE_WARREN_TRIAL_PUBKEY ?? null),
  };
}

/** The network this page talks to. Fixed for the page's life. */
export const network: Network = pick();
