// Settings, from the environment (and a few command-line flags in cli.ts).
// Every amount is in ugnot (1 GNOT = 1,000,000 ugnot).
//
// This service is for the Onyx test network (and a local gnodev). Its pool
// accounts are team-funded and must never count as users, so there is no
// mainnet preset, and a chain id of gnoland-1 is refused unless
// GUESTPASS_ALLOW_MAINNET=1 says, on purpose, that it is wanted.

import { defaultConfig, KIND_DEFAULTS, type PoolConfig } from "./pool.ts";
import type { PassKind } from "./codes.ts";
import { MAX_POOL } from "./sponsor.ts";

export const WORLD = "gno.land/r/nym-warren001/world/v1";

/** Known networks: the chain id each must report, and its indexer. Test networks only. */
export const NETWORKS: Readonly<Record<string, { readonly rpc: string; readonly chainId: string; readonly indexer: string }>> = {
  local: { rpc: "http://127.0.0.1:26657", chainId: "dev", indexer: "" },
  onyx: { rpc: "https://rpc.onyx.testnets.gno.land:443", chainId: "onyx-1", indexer: "https://indexer.onyx.testnets.gno.land/graphql/query" },
};

/** Gno.land mainnet's chain id: refused without GUESTPASS_ALLOW_MAINNET=1. */
export const MAINNET_CHAIN_ID = "gnoland-1";

/** Where `serve` listens unless GUESTPASS_PORT says otherwise. */
export const DEFAULT_PORT = 8794;

export interface ServiceConfig {
  readonly rpc: string;
  readonly chainId: string;
  readonly world: string;
  /** "" scans blocks over RPC (a local gnodev) */
  readonly indexer: string;
  readonly sponsorFile: string;
  readonly statePath: string;
  /** where the public list of pool addresses is written; "" for nowhere */
  readonly listPath: string;
  readonly host: string;
  readonly port: number;
  /** the web client's origin, for CORS; "" sends no CORS headers */
  readonly allowOrigin: string;
  /**
   * a header set by a proxy you run that names the client's address; "" uses
   * the socket's. Best a single value the proxy overwrites (cf-connecting-ip);
   * of a list (x-forwarded-for) the last entry is taken (server.ts).
   */
  readonly trustHeader: string;
  readonly sweepSec: number;
  readonly pool: PoolConfig;
}

export class ConfigError extends Error {
  override readonly name = "ConfigError";
}

/** "90", "90s", "30m", "2h", "3d" in seconds. */
export function durationSec(s: string): number {
  const m = /^(\d{1,7})([smhd]?)$/u.exec(s.trim());
  if (!m?.[1]) throw new ConfigError(`"${s}" is not a duration such as 90s, 30m, 2h or 3d`);
  return Number(m[1]) * { "": 1, s: 1, m: 60, h: 3600, d: 86_400 }[(m[2] ?? "") as "" | "s" | "m" | "h" | "d"];
}

function ugnot(name: string, v: string): bigint {
  if (!/^\d{1,18}$/u.test(v.trim())) throw new ConfigError(`${name} must be a whole number of ugnot, got "${v}"`);
  return BigInt(v.trim());
}

function int(name: string, v: string, lo: number, hi: number): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < lo || n > hi) throw new ConfigError(`${name} must be a whole number from ${String(lo)} to ${String(hi)}`);
  return n;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Settings from `env` (GUESTPASS_*), with `over` (command-line flags) winning. */
export function loadConfig(env: Env, over: Readonly<Record<string, string>> = {}): ServiceConfig {
  const get = (k: string): string | undefined => over[k] ?? env[`GUESTPASS_${k}`];
  const net = NETWORKS[get("NETWORK") ?? "local"];
  if (!net) throw new ConfigError(`GUESTPASS_NETWORK must be one of ${Object.keys(NETWORKS).join(", ")} (guest passes are for test networks)`);
  const kindRaw = get("KIND") ?? "staged";
  if (kindRaw !== "full" && kindRaw !== "staged") throw new ConfigError("GUESTPASS_KIND must be full or staged");
  const kind: PassKind = kindRaw;
  const d = defaultConfig(kind);
  const opt = <T>(k: string, parse: (v: string) => T, dflt: T): T => {
    const v = get(k);
    return v === undefined || v === "" ? dflt : parse(v);
  };
  const pool: PoolConfig = {
    size: opt("ACCOUNTS", (v) => int("GUESTPASS_ACCOUNTS", v, 1, MAX_POOL), d.size),
    kind,
    capUgnot: opt("CAP_UGNOT", (v) => ugnot("GUESTPASS_CAP_UGNOT", v), KIND_DEFAULTS[kind].capUgnot),
    reserveUgnot: opt("RESERVE_UGNOT", (v) => ugnot("GUESTPASS_RESERVE_UGNOT", v), KIND_DEFAULTS[kind].reserveUgnot),
    ttlSec: opt("TTL", durationSec, d.ttlSec),
    floorUgnot: opt("FLOOR_UGNOT", (v) => ugnot("GUESTPASS_FLOOR_UGNOT", v), d.floorUgnot),
    dailyPasses: opt("DAILY_PASSES", (v) => int("GUESTPASS_DAILY_PASSES", v, 0, 100_000), d.dailyPasses),
    dailyBurnUgnot: opt("DAILY_BURN_UGNOT", (v) => ugnot("GUESTPASS_DAILY_BURN_UGNOT", v), d.dailyBurnUgnot),
    prepared: opt("PREPARED", (v) => int("GUESTPASS_PREPARED", v, 0, MAX_POOL), d.prepared),
    foreignDepositUgnot: opt("FOREIGN_DEPOSIT_UGNOT", (v) => ugnot("GUESTPASS_FOREIGN_DEPOSIT_UGNOT", v), d.foreignDepositUgnot),
    minLeftUgnot: opt("MIN_LEFT_UGNOT", (v) => ugnot("GUESTPASS_MIN_LEFT_UGNOT", v), d.minLeftUgnot),
    perClientSec: opt("PER_CLIENT", durationSec, d.perClientSec),
    banSec: opt("BAN", durationSec, d.banSec),
    maxWatchLag: opt("MAX_WATCH_LAG", (v) => int("GUESTPASS_MAX_WATCH_LAG", v, 0, 1_000_000), d.maxWatchLag),
    revokeEach: opt("REVOKE", (v) => {
      if (v !== "all" && v !== "each") throw new ConfigError("GUESTPASS_REVOKE must be all or each");
      return v === "each";
    }, d.revokeEach),
  };
  if (pool.ttlSec < 60 && get("ALLOW_SHORT_TTL") !== "1") throw new ConfigError("GUESTPASS_TTL under a minute is for tests only (set GUESTPASS_ALLOW_SHORT_TTL=1)");
  if (pool.capUgnot <= 0n) throw new ConfigError("GUESTPASS_CAP_UGNOT must be positive");
  const chainId = get("CHAIN_ID") ?? net.chainId;
  if (chainId === MAINNET_CHAIN_ID && get("ALLOW_MAINNET") !== "1") {
    throw new ConfigError(`guest passes are for the Onyx test network: team-funded pool accounts must not show up as users on mainnet (${MAINNET_CHAIN_ID}). Set GUESTPASS_ALLOW_MAINNET=1 only if that is a decision.`);
  }
  return {
    rpc: get("RPC") ?? net.rpc,
    chainId,
    world: get("WORLD") ?? WORLD,
    indexer: get("INDEXER") ?? net.indexer,
    sponsorFile: get("SPONSOR_FILE") ?? "",
    statePath: get("STATE") ?? "",
    listPath: get("LIST") ?? "",
    host: get("HOST") ?? "127.0.0.1",
    port: opt("PORT", (v) => int("GUESTPASS_PORT", v, 1, 65_535), DEFAULT_PORT),
    allowOrigin: get("ALLOW_ORIGIN") ?? "",
    trustHeader: (get("TRUST_HEADER") ?? "").toLowerCase(),
    sweepSec: opt("SWEEP", durationSec, 30),
    pool,
  };
}
