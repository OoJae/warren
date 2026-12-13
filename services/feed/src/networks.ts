// The networks Warren runs on, as web/src/config/networks.ts and
// tools/launch.sh know them. A local gnodev has no indexer: the watchers
// read its blocks over JSON-RPC instead.

export const WORLD_PATH = "gno.land/r/nym-warren001/world/v1";
export const STEWARDS_PATH = "gno.land/r/nym-warren001/stewards/v1";

export type NetworkKey = "local" | "onyx" | "mainnet";

export interface Network {
  readonly key: NetworkKey;
  readonly chainId: string;
  /** JSON-RPC over HTTP */
  readonly rpc: string;
  /** a tx-indexer's GraphQL endpoint, or null to scan blocks over RPC */
  readonly indexer: string | null;
  /** gnoweb, for links */
  readonly gnoweb: string;
  readonly world: string;
}

export const NETWORKS: Readonly<Record<NetworkKey, Network>> = {
  local: {
    key: "local",
    chainId: "dev",
    rpc: "http://127.0.0.1:26657",
    indexer: null,
    gnoweb: "http://127.0.0.1:8888",
    world: WORLD_PATH,
  },
  onyx: {
    key: "onyx",
    chainId: "onyx-1",
    rpc: "https://rpc.onyx.testnets.gno.land:443",
    indexer: "https://indexer.onyx.testnets.gno.land/graphql/query",
    gnoweb: "https://onyx.testnets.gno.land",
    world: WORLD_PATH,
  },
  mainnet: {
    key: "mainnet",
    chainId: "gnoland-1",
    rpc: "https://rpc.gno.land:443",
    indexer: "https://indexer.gno.land/graphql/query",
    gnoweb: "https://gno.land",
    world: WORLD_PATH,
  },
};

export interface NetworkOverrides {
  readonly network?: string | undefined;
  readonly rpc?: string | undefined;
  /** "" or "none" turns the indexer off (RPC block scanning instead) */
  readonly indexer?: string | undefined;
  readonly gnoweb?: string | undefined;
  readonly chainId?: string | undefined;
  readonly world?: string | undefined;
}

/** A known network with any of its endpoints overridden; "local" when none is named. */
export function resolveNetwork(o: NetworkOverrides): Network {
  const key = o.network ?? "local";
  if (!Object.hasOwn(NETWORKS, key)) throw new Error(`unknown network "${key}": use local, onyx or mainnet, and override endpoints with --rpc, --indexer, --gnoweb`);
  const base = NETWORKS[key as NetworkKey];
  const indexer = o.indexer === undefined ? base.indexer : o.indexer === "" || o.indexer === "none" ? null : o.indexer;
  return {
    key: base.key,
    chainId: o.chainId ?? base.chainId,
    rpc: o.rpc ?? base.rpc,
    indexer,
    gnoweb: (o.gnoweb ?? base.gnoweb).replace(/\/+$/, ""),
    world: o.world ?? base.world,
  };
}
