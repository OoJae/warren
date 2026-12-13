// The networks Warren knows (docs/design-web.md §3.3). The build picks one
// with VITE_WARREN_NETWORK; dev builds also accept ?net=local|onyx.

export const WORLD_PATH = "gno.land/r/nym-warren001/world/v1" as const;
export const MAX_DEPOSIT = "500000ugnot";

export interface Network {
  readonly key: "onyx" | "local";
  readonly chainId: string;
  readonly label: string;
  readonly shortLabel: string;
  /** JSON-RPC over HTTP POST */
  readonly rpcUrl: string;
  /** links only: $source, ghost pages, journeys */
  readonly gnowebUrl: string;
  readonly indexerUrl: string | null;
  readonly faucetUrl: string | null;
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
  worldPath: WORLD_PATH,
  instantPlay: true,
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
  worldPath: WORLD_PATH,
  instantPlay: true,
};

function pick(): Network {
  const env = import.meta.env;
  let key = env.VITE_WARREN_NETWORK ?? (env.DEV ? "local" : "onyx");
  if (env.DEV && typeof location !== "undefined") {
    const q = new URLSearchParams(location.search).get("net");
    if (q === "local" || q === "onyx") key = q;
  }
  const base = key === "local" ? LOCAL : ONYX;
  return {
    ...base,
    rpcUrl: env.VITE_RPC_URL ?? base.rpcUrl,
    gnowebUrl: env.VITE_GNOWEB_URL ?? base.gnowebUrl,
  };
}

/** The network this page talks to. Fixed for the page's life. */
export const network: Network = pick();
