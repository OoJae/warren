// Networks, caps and the knobs an operator can turn (flags, then the
// environment, then these defaults).

import { NETWORKS as FEED_NETWORKS, WORLD_PATH } from "@warren/feed";
import { DEPOSIT_CONFIRM_UGNOT, MAX_DEPOSIT_UGNOT } from "@warren/session-signer";

export const WORLD = WORLD_PATH;

export type NetworkName = "local" | "onyx" | "mainnet";

export interface Network {
  readonly name: NetworkName;
  readonly rpc: string;
  readonly chainId: string;
  readonly world: string;
  /** A tx-indexer's GraphQL endpoint, or null to scan blocks over RPC (a local chain). */
  readonly indexer: string | null;
  readonly gnoweb: string;
}

/** The three networks, as services/feed knows them. */
export function network(name: string, o: { rpc?: string | undefined; chainId?: string | undefined; indexer?: string | undefined } = {}): Network {
  if (name !== "local" && name !== "onyx" && name !== "mainnet") throw new Error(`unknown network "${name}": use local, onyx or mainnet`);
  const base = FEED_NETWORKS[name];
  const indexer = o.indexer === undefined ? base.indexer : o.indexer === "" || o.indexer === "none" ? null : o.indexer;
  return { name, rpc: o.rpc ?? base.rpc, chainId: o.chainId ?? base.chainId, world: base.world, indexer, gnoweb: base.gnoweb };
}

/** A node on this machine: the only kind setup --auto signs for, and the only kind the integration tests talk to. */
export function isLocalRpc(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/u.test(url);
}

/** What the server will spend, on top of the session's own limit on chain. */
export interface Caps {
  /** max_deposit on every Do: the most storage one command may pay for (ugnot). */
  readonly maxDepositUgnot: bigint;
  /** The most one command may pay in fees (ugnot). */
  readonly maxFeeUgnot: bigint;
  /** Commands sent per UTC day. */
  readonly dailyCommands: number;
  /** Fees and deposits per UTC day (ugnot). */
  readonly dailySpendUgnot: bigint;
  /** Seconds between two commands sent. */
  readonly minIntervalSec: number;
  /** Seconds between two says or emotes. */
  readonly speechIntervalSec: number;
  /** Sending stops after this many commands in a row that the chain refused after they were signed. */
  readonly maxFailures: number;
}

/**
 * 0.3 GNOT of deposit a command: the Star Chart's three item-granting steps
 * stored 0.20 to 0.24 GNOT each on Onyx (README, the tour), and 0.3 GNOT is
 * where the web client starts asking its player to confirm. 0.05 GNOT of
 * fee: no launch command used more than 20M gas, 0.024 GNOT at x1.2.
 */
export const DEFAULT_CAPS: Caps = {
  maxDepositUgnot: DEPOSIT_CONFIRM_UGNOT,
  maxFeeUgnot: 50_000n,
  dailyCommands: 200,
  dailySpendUgnot: 2_000_000n,
  minIntervalSec: 4,
  speechIntervalSec: 20,
  maxFailures: 5,
};

/** The web client's hard cap (0.5 GNOT): no setting goes above it. */
export const DEPOSIT_CEILING_UGNOT = MAX_DEPOSIT_UGNOT;

type Env = Readonly<Record<string, string | undefined>>;

function int(env: Env, key: string, def: number, min: number, max: number): number {
  const v = env[key];
  if (v === undefined || v === "") return def;
  if (!/^\d{1,12}$/u.test(v)) throw new Error(`${key} must be a whole number`);
  const n = Number(v);
  if (n < min || n > max) throw new Error(`${key} must be between ${min} and ${max}`);
  return n;
}

function ugnot(env: Env, key: string, def: bigint, max: bigint): bigint {
  const v = env[key];
  if (v === undefined || v === "") return def;
  if (!/^\d{1,15}$/u.test(v)) throw new Error(`${key} is an amount of ugnot, a whole number`);
  const n = BigInt(v);
  if (n <= 0n || n > max) throw new Error(`${key} must be between 1 and ${max.toString()}`);
  return n;
}

/** The caps, from WARREN_MCP_* variables over the defaults. None may exceed the web client's own ceilings. */
export function capsFromEnv(env: Env): Caps {
  return {
    maxDepositUgnot: ugnot(env, "WARREN_MCP_MAX_DEPOSIT_UGNOT", DEFAULT_CAPS.maxDepositUgnot, DEPOSIT_CEILING_UGNOT),
    maxFeeUgnot: ugnot(env, "WARREN_MCP_MAX_FEE_UGNOT", DEFAULT_CAPS.maxFeeUgnot, 250_000n),
    dailyCommands: int(env, "WARREN_MCP_DAILY_COMMANDS", DEFAULT_CAPS.dailyCommands, 1, 5000),
    dailySpendUgnot: ugnot(env, "WARREN_MCP_DAILY_SPEND_UGNOT", DEFAULT_CAPS.dailySpendUgnot, 100_000_000n),
    minIntervalSec: int(env, "WARREN_MCP_MIN_INTERVAL_S", DEFAULT_CAPS.minIntervalSec, 0, 3600),
    speechIntervalSec: int(env, "WARREN_MCP_SPEECH_INTERVAL_S", DEFAULT_CAPS.speechIntervalSec, 0, 3600),
    maxFailures: int(env, "WARREN_MCP_MAX_FAILURES", DEFAULT_CAPS.maxFailures, 1, 100),
  };
}

/** Session defaults for setup: a day's play, bounded. 3 GNOT for 24 h bounds a leaked key at 3 GNOT. */
export const DEFAULT_SPEND_LIMIT_UGNOT = 3_000_000n;
export const DEFAULT_SPEND_PERIOD_SEC = 0;
export const DEFAULT_EXPIRES = "24h";
/** The longest session setup will plan, and the longest grant the server will sign under. */
export const MAX_EXPIRES_SEC = 7 * 86_400;
/** The most a grant may let the session spend over the rest of its life, or the server will not sign under it. */
export const GRANT_SPEND_CEILING_UGNOT = 10_000_000n;
/** Slack for the clock of the machine that ran gnokey (its -expires-at counts from its own clock). */
export const GRANT_CLOCK_SKEW_SEC = 600;

/**
 * The most a session may spend from now until it expires: its limit once if
 * the limit is for its whole life (period 0), else once for the period it is
 * in and once more for every refill before it expires.
 */
export function grantSpendBound(spendLimitUgnot: bigint, spendPeriodSec: number, lifeSec: number): bigint {
  if (spendLimitUgnot <= 0n) return 0n;
  if (spendPeriodSec <= 0) return spendLimitUgnot;
  return spendLimitUgnot * BigInt(Math.floor(Math.max(0, lifeSec) / spendPeriodSec) + 1);
}

/** "90m", "24h", "3d", "1w" (gnokey's -expires-at durations) in seconds. */
export function durationSec(s: string): number {
  const m = /^(\d{1,6})([smhdw])$/u.exec(s.trim());
  if (!m?.[1] || !m[2]) throw new RangeError(`"${s}" is not a duration such as 90m, 24h, 3d or 1w`);
  const unit = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 }[m[2] as "s" | "m" | "h" | "d" | "w"];
  return Number(m[1]) * unit;
}
