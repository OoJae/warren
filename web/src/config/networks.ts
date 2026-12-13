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
};

function pick(): Network {
  const env = import.meta.env;
  let key: NetworkKey = env.VITE_WARREN_NETWORK ?? (env.DEV ? "local" : "onyx");
  if (env.DEV && typeof location !== "undefined") {
    const q = new URLSearchParams(location.search).get("net");
    if (q === "local" || q === "onyx" || q === "mainnet") key = q;
  }
  const base = key === "local" ? LOCAL : key === "mainnet" ? MAINNET : ONYX;
  return {
    ...base,
    rpcUrl: env.VITE_RPC_URL ?? base.rpcUrl,
    gnowebUrl: env.VITE_GNOWEB_URL ?? base.gnowebUrl,
  };
}

/** The network this page talks to. Fixed for the page's life. */
export const network: Network = pick();
