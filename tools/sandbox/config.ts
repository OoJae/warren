// The sandbox's settings, from the environment (README, "Settings"). Every
// amount is in ugnot; 1 GNOT is 1,000,000 ugnot.

import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { baseProblem } from "./chainid.ts";

export interface Config {
  /** keys, logs and the examples copy; survives resets */
  readonly stateDir: string;
  /** SANDBOX_CHAIN_ID: each run's chain id is this and the run's start (chainid.ts) */
  readonly chainIdBase: string;
  /** the node's RPC, always on 127.0.0.1 */
  readonly rpcPort: number;
  /** where the proxy listens: host:port */
  readonly listenHost: string;
  readonly listenPort: number;
  /** read X-Forwarded-For from a proxy on this host */
  readonly trustProxy: boolean;
  /** Access-Control-Allow-Origin for the RPC */
  readonly corsOrigin: string;
  /** origins other than the sandbox's own page whose pages may ask the faucet for a drip (the web client's) */
  readonly faucetOrigins: readonly string[];
  /** the nightly reset, UTC "HH:MM" */
  readonly resetAt: string;
  readonly dripUgnot: bigint;
  readonly floatUgnot: bigint;
  readonly adminUgnot: bigint;
  /** drips per address, and per client, between two resets */
  readonly dripsPerAddress: number;
  readonly dripsPerClient: number;
  /** seconds a client waits between two drips */
  readonly dripGapSec: number;
  /** drips an hour for everyone together */
  readonly dripsPerHour: number;
  /** rooms the lister lists for one owner between two resets */
  readonly listsPerOwner: number;
  readonly maxTxGas: bigint;
  readonly maxBodyBytes: number;
  /** "templates" (the Workshop's seven) or "none" */
  readonly seed: "templates" | "none";
  readonly gnodev: string;
  readonly gnokey: string;
  readonly gnoroot: string;
  readonly repoRoot: string;
}

/** tools/sandbox/../.. */
export const REPO_ROOT = resolve(import.meta.dirname, "../..");

function goBin(name: string): string {
  let gopath = process.env["GOPATH"] ?? "";
  if (gopath === "") {
    try {
      gopath = execFileSync("go", ["env", "GOPATH"], { encoding: "utf8" }).trim();
    } catch {
      gopath = join(homedir(), "go");
    }
  }
  return join(gopath, "bin", name);
}

function int(env: NodeJS.ProcessEnv, key: string, dflt: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return dflt;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key}=${raw}: an integer from ${String(min)} to ${String(max)}`);
  return n;
}

/** A comma-separated list of origins (scheme://host[:port], no path). */
function origins(env: NodeJS.ProcessEnv, key: string): string[] {
  const raw = env[key] ?? "";
  const out = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  for (const o of out) {
    if (!/^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/u.test(o)) throw new Error(`${key}: ${o} is not an origin (scheme://host[:port])`);
  }
  return out;
}

function ugnot(env: NodeJS.ProcessEnv, key: string, dflt: bigint): bigint {
  const raw = env[key];
  if (raw === undefined || raw === "") return dflt;
  if (!/^\d{1,18}$/u.test(raw)) throw new Error(`${key}=${raw}: an amount in ugnot`);
  return BigInt(raw);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const listen = env["SANDBOX_LISTEN"] ?? "127.0.0.1:8080";
  const lm = /^(.+):(\d{1,5})$/u.exec(listen);
  if (lm?.[1] === undefined || lm[2] === undefined) throw new Error(`SANDBOX_LISTEN=${listen}: host:port`);
  const resetAt = env["SANDBOX_RESET_AT"] ?? "04:00";
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(resetAt)) throw new Error(`SANDBOX_RESET_AT=${resetAt}: HH:MM, UTC`);
  const seed = env["SANDBOX_SEED"] ?? "templates";
  if (seed !== "templates" && seed !== "none") throw new Error(`SANDBOX_SEED=${seed}: templates or none`);
  const chainIdBase = env["SANDBOX_CHAIN_ID"] ?? "warren-sandbox";
  const baseBad = baseProblem(chainIdBase);
  if (baseBad !== null) throw new Error(`SANDBOX_CHAIN_ID=${chainIdBase}: ${baseBad}`);
  const gnodev = env["SANDBOX_GNODEV"] ?? goBin("gnodev");
  return {
    stateDir: resolve(env["SANDBOX_STATE_DIR"] ?? join(homedir(), ".local", "state", "warren-sandbox")),
    chainIdBase,
    rpcPort: int(env, "SANDBOX_RPC_PORT", 26657, 1, 65535),
    listenHost: lm[1],
    listenPort: Number(lm[2]),
    trustProxy: env["SANDBOX_TRUST_PROXY"] === "1",
    corsOrigin: env["SANDBOX_CORS_ORIGIN"] ?? "*",
    faucetOrigins: origins(env, "SANDBOX_FAUCET_ORIGINS"),
    resetAt,
    dripUgnot: ugnot(env, "SANDBOX_DRIP_UGNOT", 5_000_000n),
    floatUgnot: ugnot(env, "SANDBOX_FLOAT_UGNOT", 2_000_000_000n),
    adminUgnot: ugnot(env, "SANDBOX_ADMIN_UGNOT", 1_000_000_000n),
    dripsPerAddress: int(env, "SANDBOX_DRIPS_PER_ADDRESS", 1, 1, 100),
    dripsPerClient: int(env, "SANDBOX_DRIPS_PER_CLIENT", 3, 1, 1000),
    dripGapSec: int(env, "SANDBOX_DRIP_GAP_SEC", 60, 0, 86_400),
    dripsPerHour: int(env, "SANDBOX_DRIPS_PER_HOUR", 20, 1, 100_000),
    listsPerOwner: int(env, "SANDBOX_LISTS_PER_OWNER", 5, 0, 1000),
    maxTxGas: BigInt(int(env, "SANDBOX_MAX_TX_GAS", 500_000_000, 1_000_000, 3_000_000_000)),
    maxBodyBytes: int(env, "SANDBOX_MAX_BODY_BYTES", 512 * 1024, 1024, 2_000_000),
    seed,
    gnodev,
    gnokey: env["SANDBOX_GNOKEY"] ?? goBin("gnokey"),
    gnoroot: env["GNOROOT"] ?? "",
    repoRoot: REPO_ROOT,
  };
}
