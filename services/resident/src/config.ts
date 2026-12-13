// Networks, defaults and the knobs an operator can turn (flags, then
// environment, then these defaults).

export const WORLD = "gno.land/r/nym-warren001/world/v1";

export interface Network {
  readonly name: string;
  readonly rpc: string;
  readonly chainId: string;
  readonly world: string;
}

export const NETWORKS: Readonly<Record<string, Network>> = {
  local: { name: "local", rpc: "http://127.0.0.1:26657", chainId: "dev", world: WORLD },
  onyx: { name: "onyx", rpc: "https://rpc.onyx.testnets.gno.land:443", chainId: "onyx-1", world: WORLD },
  mainnet: { name: "mainnet", rpc: "https://rpc.gno.land:443", chainId: "gnoland-1", world: WORLD },
};

/** A node on this machine: the only kind the resident's automatic setup will sign for. */
export function isLocalRpc(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/u.test(url);
}

/** The model a declared resident runs by default: the most capable current Claude model the claude-api guidance recommends. */
export const DEFAULT_MODEL = "claude-opus-5-5";

/** Session defaults: tight and short. 2 GNOT a day for 3 days bounds a leaked key at 6 GNOT. */
export const DEFAULT_SPEND_LIMIT_UGNOT = 2_000_000n;
export const DEFAULT_SPEND_PERIOD_SEC = 86_400;
export const DEFAULT_EXPIRES = "72h";
/** Longest session setup will plan: a resident's key should be short-lived. */
export const MAX_EXPIRES_SEC = 30 * 86_400;

/** "90m", "72h", "3d", "1w" (gnokey's -expires-at durations) in seconds. */
export function durationSec(s: string): number {
  const m = /^(\d{1,6})([smhdw])$/u.exec(s.trim());
  if (!m?.[1] || !m[2]) throw new RangeError(`"${s}" is not a duration such as 90m, 72h, 3d or 1w`);
  const unit = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 }[m[2] as "s" | "m" | "h" | "d" | "w"];
  return Number(m[1]) * unit;
}

export interface RunLimits {
  /** Seconds between two actions: a uniform pick in [min, max]. */
  readonly minIntervalSec: number;
  readonly maxIntervalSec: number;
  /** How often to read the room while waiting (seconds). */
  readonly pollSec: number;
  /** Wander on after this long without acting (seconds). */
  readonly wanderAfterSec: number;
  /** Actions (transactions) per UTC day. */
  readonly dailyActions: number;
  /** Fees and deposits per UTC day, on top of the session's own limit (ugnot). */
  readonly dailySpendUgnot: bigint;
  /** max_deposit of every command (ugnot). */
  readonly maxDepositUgnot: bigint;
  /** The most one command may pay in fees (ugnot). */
  readonly maxFeeUgnot: bigint;
  /** Say or emote at most this many times in a row before someone else speaks in the room. */
  readonly maxConsecutiveSays: number;
  /** A player who joined within this many blocks is a newcomer (some 1.75 hours at 3.5 s a block). */
  readonly newcomerBlocks: number;
}

export const DEFAULT_LIMITS: RunLimits = {
  minIntervalSec: 30,
  maxIntervalSec: 60,
  pollSec: 15,
  wanderAfterSec: 480,
  dailyActions: 120,
  dailySpendUgnot: 1_500_000n,
  maxDepositUgnot: 100_000n,
  maxFeeUgnot: 50_000n,
  maxConsecutiveSays: 2,
  newcomerBlocks: 1800,
};

type Env = Readonly<Record<string, string | undefined>>;

function num(env: Env, key: string, def: number, min: number, max: number): number {
  const v = env[key];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new RangeError(`${key} must be a number in [${min}, ${max}]`);
  return n;
}

function big(env: Env, key: string, def: bigint): bigint {
  const v = env[key];
  if (v === undefined || v === "") return def;
  if (!/^\d{1,15}$/u.test(v)) throw new RangeError(`${key} must be a whole number of ugnot`);
  return BigInt(v);
}

/** Run limits from RESIDENT_* variables over the defaults (flags override these in the CLI). */
export function limitsFromEnv(env: Env, base: RunLimits = DEFAULT_LIMITS): RunLimits {
  const l: RunLimits = {
    minIntervalSec: num(env, "RESIDENT_MIN_INTERVAL_S", base.minIntervalSec, 0, 86_400),
    maxIntervalSec: num(env, "RESIDENT_MAX_INTERVAL_S", base.maxIntervalSec, 0, 86_400),
    pollSec: num(env, "RESIDENT_POLL_S", base.pollSec, 0.2, 3600),
    wanderAfterSec: num(env, "RESIDENT_WANDER_AFTER_S", base.wanderAfterSec, 0, 86_400),
    dailyActions: num(env, "RESIDENT_DAILY_ACTIONS", base.dailyActions, 0, 10_000),
    dailySpendUgnot: big(env, "RESIDENT_DAILY_SPEND_UGNOT", base.dailySpendUgnot),
    maxDepositUgnot: big(env, "RESIDENT_MAX_DEPOSIT_UGNOT", base.maxDepositUgnot),
    maxFeeUgnot: big(env, "RESIDENT_MAX_FEE_UGNOT", base.maxFeeUgnot),
    maxConsecutiveSays: num(env, "RESIDENT_MAX_CONSECUTIVE_SAYS", base.maxConsecutiveSays, 1, 16),
    newcomerBlocks: num(env, "RESIDENT_NEWCOMER_BLOCKS", base.newcomerBlocks, 0, 1_000_000),
  };
  return checkLimits(l);
}

export function checkLimits(l: RunLimits): RunLimits {
  if (l.maxIntervalSec < l.minIntervalSec) throw new RangeError("the maximum interval is below the minimum");
  if (l.maxDepositUgnot <= 0n || l.maxDepositUgnot > 500_000n) throw new RangeError("the deposit cap must be 1 to 500000 ugnot");
  if (l.maxFeeUgnot <= 0n || l.maxFeeUgnot > 250_000n) throw new RangeError("the fee ceiling must be 1 to 250000 ugnot");
  return l;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface BrainConfig {
  readonly model: string;
  readonly effort: Effort;
  readonly maxTokens: number;
  /** Server-side refusal fallbacks ("default") on models that take them. */
  readonly fallbacks: boolean;
}

export function brainFromEnv(env: Env): BrainConfig {
  const effort = env["RESIDENT_EFFORT"] ?? "medium";
  if (!["low", "medium", "high", "xhigh", "max"].includes(effort)) throw new RangeError("RESIDENT_EFFORT must be low, medium, high, xhigh or max");
  return {
    model: env["RESIDENT_MODEL"] ?? DEFAULT_MODEL,
    effort: effort as Effort,
    maxTokens: num(env, "RESIDENT_MAX_TOKENS", 16_000, 1024, 128_000),
    fallbacks: env["RESIDENT_FALLBACKS"] !== "off",
  };
}
