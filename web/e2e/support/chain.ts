// Node-side helpers for a local gnodev chain (dev only, chain-id "dev"):
// start/stop the node, launch the Warren on it with tools/launch.sh, keys in
// a throwaway gnokey home, signed calls through gnokey, and read-only
// JSON-RPC. Used by the e2e global setup, the mock wallet bridge and
// e2e/support/dev-node. Never point these at a public network.

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TRIAL_ADDRESS, TRIAL_FUND_UGNOT } from "./trial.ts";

export const WORLD = "gno.land/r/nym-warren001/world/v1";
export const STEWARDS = "gno.land/r/nym-warren001/stewards/v1";
/** The launch key here: gnodev's test1 is the deployer, the world's admin and the first steward. */
export const LAUNCH_KEY = "test1";
/** gnodev's well-known, publicly documented test1 key (dev chains only). */
const TEST1_MNEMONIC =
  "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";
export const TEST1_ADDR = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

export interface ChainEnv {
  /** e.g. http://127.0.0.1:29557 */
  readonly rpc: string;
  readonly chainId: string;
  /** gnokey -home with the keys this chain uses (a temp dir). */
  readonly keysHome: string;
  readonly gnokey: string;
}

export const repoRoot = resolve(import.meta.dirname, "../../..");

function goBin(name: string): string {
  const gopath = process.env["GOPATH"] ?? join(process.env["HOME"] ?? "", "go");
  return join(gopath, "bin", name);
}

/** The gnokey the tests sign with: GNOKEY (CI sets it), else $(go env GOPATH)/bin. */
export const GNOKEY = process.env["GNOKEY"] ?? goBin("gnokey");

function run(cmd: string, args: readonly string[], stdin: string, timeoutMs = 60_000, env?: NodeJS.ProcessEnv): Promise<{ code: number; out: string }> {
  return new Promise((ok) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 << 20, ...(env ? { env } : {}) }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      ok({ code, out: `${stdout}${stderr}` });
    });
    child.stdin?.end(stdin);
  });
}

export async function rpcCall<T>(rpc: string, method: string, params: Record<string, unknown>): Promise<T> {
  const r = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = (await r.json()) as { result?: T; error?: unknown };
  if (j.error !== undefined || j.result === undefined) throw new Error(`rpc ${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

interface AbciResult { response: { ResponseBase: { Error: unknown; Data: string | null; Log: string } } }

/** The string a world read returns (vm/qeval_json). */
export async function qeval(rpc: string, expr: string): Promise<string> {
  const data = Buffer.from(`${WORLD}.${expr}`).toString("base64");
  const r = await rpcCall<AbciResult>(rpc, "abci_query", { path: "vm/qeval_json", data });
  const rb = r.response.ResponseBase;
  if (rb.Error) throw new Error(rb.Log.slice(0, 300));
  const j = JSON.parse(Buffer.from(rb.Data ?? "", "base64").toString()) as { results: { V?: { value?: string } }[] };
  return j.results[0]?.V?.value ?? "";
}

/** An account's ugnot and sequence (auth/accounts); null when the chain has no such account. */
export async function accountOf(rpc: string, address: string): Promise<{ ugnot: number; sequence: string } | null> {
  const r = await rpcCall<AbciResult>(rpc, "abci_query", { path: `auth/accounts/${address}`, data: "" });
  const data = r.response.ResponseBase.Data;
  if (data === null || data === "") return null;
  const j = JSON.parse(Buffer.from(data, "base64").toString()) as { BaseAccount?: { coins?: string; sequence?: string } } | null;
  if (!j?.BaseAccount) return null;
  const m = /(\d+)ugnot/.exec(j.BaseAccount.coins ?? "");
  return { ugnot: Number(m?.[1] ?? "0"), sequence: j.BaseAccount.sequence ?? "0" };
}

/** Wait until the node answers (it has no Warren yet: tools/launch.sh deploys it). */
export async function waitForNode(rpc: string, timeoutMs = 90_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try {
      await rpcCall<unknown>(rpc, "status", {});
      return;
    } catch {
      // not up yet
    }
    if (Date.now() > until) throw new Error(`gnodev at ${rpc} did not come up`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** True when the world realm answers WorldJSON at rpc. */
export async function worldUp(rpc: string): Promise<boolean> {
  try {
    return (await qeval(rpc, "WorldJSON()")).startsWith("{");
  } catch {
    return false;
  }
}

export interface NodeHandle { readonly child: ChildProcess; readonly home: string; readonly log: string }

/** The example packages Warren imports, which a launch-style gnodev preloads (tools/launch.sh). */
const EXAMPLES = [
  "gno.land/p/nt/avl/v0", "gno.land/p/nt/seqid/v0", "gno.land/p/nt/ufmt/v0", "gno.land/p/nt/mux/v0",
  "gno.land/p/nt/testutils/v0", "gno.land/p/nt/markdown/foreign/v0", "gno.land/p/moul/txlink/v0",
];

/**
 * Start gnodev as the launch expects it (tools/launch.sh, "Local"): from a
 * directory outside the repository, so that it preloads none of Warren's
 * packages, with only the example packages Warren imports. launchWorld then
 * deploys the Warren on it exactly as on a real network.
 */
export async function startNode(opts: { rpcPort: number; webPort: number; dir?: string }): Promise<NodeHandle> {
  const home = opts.dir ?? (await mkdtemp(join(tmpdir(), "warren-gnodev-")));
  await mkdir(join(home, "gnohome"), { recursive: true });
  const args = [
    "local", "-no-watch",
    "-node-rpc-listener", `127.0.0.1:${String(opts.rpcPort)}`,
    "-web-listener", `127.0.0.1:${String(opts.webPort)}`,
    "-home", join(home, "gnohome"),
    "-paths", EXAMPLES.join(","),
  ];
  const log = join(home, "gnodev.log");
  const { openSync } = await import("node:fs");
  const fd = openSync(log, "w");
  const child = spawn(process.env["GNODEV"] ?? goBin("gnodev"), args, { cwd: home, stdio: ["ignore", fd, fd], detached: false });
  await writeFile(join(home, "pid"), String(child.pid ?? ""));
  return { child, home, log };
}

/**
 * Launch the Warren on a local node with tools/launch.sh, as test1 (the
 * launch key: the world's admin, the first steward, the owner of every launch
 * room): deploy, list and dig the launch rooms, open the portal hall, hand
 * governance to the stewards. -T leaves the tests out, which only saves gas.
 * The password file is empty (test1's password here) and lives in the
 * throwaway key home. Its output goes to `logFile`.
 */
export async function launchWorld(env: ChainEnv, webPort: number, logFile: string): Promise<void> {
  const pass = join(env.keysHome, "launch.pass");
  await writeFile(pass, "");
  const r = await run("bash", [join(repoRoot, "tools/launch.sh"), "-n", "local", "-k", LAUNCH_KEY, "-H", env.keysHome, "-T"], "", 900_000, {
    ...process.env,
    WARREN_RPC: env.rpc,
    WARREN_WEB: `http://127.0.0.1:${String(webPort)}`,
    WARREN_PASSFILE: pass,
    GNOKEY: env.gnokey,
  });
  await writeFile(logFile, r.out);
  if (r.code !== 0) throw new Error(`tools/launch.sh failed (log: ${logFile}):\n${r.out.slice(-2000)}`);
}

export async function stopNode(h: NodeHandle): Promise<void> {
  const alive = (): boolean => h.child.exitCode === null && h.child.signalCode === null;
  if (!alive()) return;
  h.child.kill("SIGTERM");
  for (let i = 0; i < 20 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive()) h.child.kill("SIGKILL");
}

export async function makeEnv(rpcPort: number, dir?: string): Promise<ChainEnv> {
  const keysHome = dir ?? (await mkdtemp(join(tmpdir(), "warren-keys-")));
  await mkdir(keysHome, { recursive: true });
  const env: ChainEnv = { rpc: `http://127.0.0.1:${String(rpcPort)}`, chainId: "dev", keysHome, gnokey: GNOKEY };
  const r = await run(env.gnokey, ["add", "--recover", "-insecure-password-stdin", "-force", "-home", keysHome, "test1"], `${TEST1_MNEMONIC}\n\n\n`);
  if (r.code !== 0) throw new Error(`gnokey add test1: ${r.out}`);
  return env;
}

export async function removeEnv(env: ChainEnv): Promise<void> {
  await rm(env.keysHome, { recursive: true, force: true });
}

/** A fresh key in the throwaway home; returns its address. */
export async function addKey(env: ChainEnv, name: string): Promise<string> {
  const r = await run(env.gnokey, ["add", "-insecure-password-stdin", "-nobackup", "-force", "-home", env.keysHome, name], "\n\n");
  const m = /addr: (g1[a-z0-9]{38})/.exec(r.out);
  if (r.code !== 0 || !m?.[1]) throw new Error(`gnokey add ${name}: ${r.out}`);
  return m[1];
}

export interface CallResult { readonly ok: boolean; readonly hash: string; readonly height: number; readonly gasUsed: number; readonly out: string }

function parseGnokey(out: string, ok: boolean): CallResult {
  const hash = /TX HASH:\s+(\S*)/.exec(out)?.[1] ?? "";
  const height = Number(/HEIGHT:\s+(\d+)/.exec(out)?.[1] ?? "0");
  const gasUsed = Number(/GAS USED:\s+(\d+)/.exec(out)?.[1] ?? "0");
  return { ok, hash, height, gasUsed, out };
}

export interface CallOpts { readonly send?: string; readonly maxDeposit?: string; readonly gas?: number; readonly simulateOnly?: boolean; readonly pkg?: string }

/** Sign and broadcast (or only simulate) a world call (or o.pkg's) with a key in env.keysHome. */
export async function call(env: ChainEnv, key: string, func: string, args: readonly string[], o: CallOpts = {}): Promise<CallResult> {
  const remote = env.rpc.replace(/^https?:\/\//, "");
  const a = [
    "maketx", "call", "-pkgpath", o.pkg ?? WORLD, "-func", func,
    ...args.flatMap((x) => ["-args", x]),
    "-gas-fee", "1000000ugnot", "-gas-wanted", String(o.gas ?? 60_000_000),
    "-max-deposit", o.maxDeposit ?? "500000ugnot",
    ...(o.send ? ["-send", o.send] : []),
    "-broadcast", ...(o.simulateOnly ? ["-simulate", "only"] : []),
    "-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", env.keysHome, key,
  ];
  const r = await run(env.gnokey, a, "\n");
  return parseGnokey(r.out, r.code === 0 && !r.out.includes("--= Error =--"));
}

export async function mustCall(env: ChainEnv, key: string, func: string, args: readonly string[], o: CallOpts = {}): Promise<CallResult> {
  const r = await call(env, key, func, args, o);
  if (!r.ok) throw new Error(`${key} ${func}(${args.join(", ")}): ${r.out.slice(0, 600)}`);
  return r;
}

export async function sendCoins(env: ChainEnv, from: string, to: string, ugnot: number): Promise<void> {
  const remote = env.rpc.replace(/^https?:\/\//, "");
  const r = await run(env.gnokey, [
    "maketx", "send", "-to", to, "-send", `${String(ugnot)}ugnot`, "-gas-fee", "10000ugnot", "-gas-wanted", "5000000",
    "-broadcast", "-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", env.keysHome, from,
  ], "\n");
  if (r.code !== 0) throw new Error(`send to ${to}: ${r.out.slice(0, 400)}`);
}

/** The raw `tx` RPC result for a base64 hash (Data and Events as the browser sees them). */
export async function txByHash(rpc: string, hashB64: string): Promise<unknown> {
  return rpcCall<unknown>(rpc, "tx", { hash: hashB64 });
}

export interface SeedPlayer { readonly name: string; readonly key: string; readonly address: string }

/** Deploy the package in `dir` at `pkgpath` with a key (local chains: a fixed, generous gas and deposit). */
export async function addPackage(env: ChainEnv, key: string, dir: string, pkgpath: string): Promise<void> {
  const remote = env.rpc.replace(/^https?:\/\//, "");
  const r = await run(env.gnokey, [
    "maketx", "addpkg", "-pkgpath", pkgpath, "-pkgdir", dir,
    "-gas-fee", "1000000ugnot", "-gas-wanted", "500000000", "-max-deposit", "50000000ugnot",
    "-broadcast", "-chainid", env.chainId, "-remote", remote, "-insecure-password-stdin", "-home", env.keysHome, key,
  ], "\n", 120_000);
  if (r.code !== 0 || r.out.includes("--= Error =--")) throw new Error(`addpkg ${pkgpath}: ${r.out.slice(0, 600)}`);
}

/** A stewards' proposal by the launch key; with the council's threshold of 1 it executes at once. */
export async function propose(env: ChainEnv, kind: string, target: string, reason: string): Promise<void> {
  await mustCall(env, LAUNCH_KEY, "Propose", [kind, target, reason], { pkg: STEWARDS, maxDeposit: "3000000ugnot" });
}

interface SeedRoom { readonly path: string; readonly slug: string; readonly listed: boolean; readonly exits: readonly { dir: string; slug: string }[] }

async function roomOf(env: ChainEnv, slug: string): Promise<SeedRoom | null> {
  return JSON.parse(await qeval(env.rpc, `RoomJSON(${JSON.stringify(slug)})`)) as SeedRoom | null;
}

/** The e2e test rooms (web/e2e/realms), by slug: what each is for is in its package comment. */
export const TEST_ROOMS = ["lab", "hog", "crash", "liar"] as const;

/**
 * After launchWorld, what the e2e suite adds to the launch world, the way a
 * builder and the stewards would, and the players:
 *
 *   - the spawn is the commons (tools/launch.sh sets it; should a launch not
 *     have, the stewards set it here, with a warning);
 *   - the test rooms, deployed by test1 and listed by the stewards' vote;
 *   - their ways in, dug by the portal hall's owner (test1):
 *       portalhall —east→ lab (—east→ crash, then unlisted: "That way is closed")
 *       portalhall —west→ hog
 *       portalhall —mirror→ liar —back→ portalhall; liar —clear→ lab (an exit named like a client command)
 *   - `names` joined, each with a fresh funded key. They arrive in the spawn;
 *   - the ghost trial's account (e2e/support/trial.ts) funded, never joined.
 *
 * Safe to run again on the same node, except for the players.
 */
export async function seedWorld(env: ChainEnv, names: readonly string[]): Promise<SeedPlayer[]> {
  const commons = await roomOf(env, "commons");
  if (!commons) throw new Error("the launch rooms are missing: run launchWorld first");
  const w = JSON.parse(await qeval(env.rpc, "WorldJSON()")) as { spawn: string; policy: string };
  if (w.spawn !== commons.path) {
    console.warn(`e2e: the spawn is ${w.spawn} after tools/launch.sh, not the commons; the stewards set it`);
    await propose(env, "spawn", "commons", "Launch: newcomers arrive in the commons.");
  }

  for (const slug of TEST_ROOMS) {
    if ((await roomOf(env, slug)) === null) await addPackage(env, LAUNCH_KEY, join(repoRoot, "web/e2e/realms", slug, "v1"), `gno.land/r/nym-warren001/e2e/${slug}/v1`);
    if ((await roomOf(env, slug))?.listed !== true) await propose(env, "list", slug, `E2E: list the test room ${slug}.`);
  }
  const dig = async (from: string, dir: string, to: string, back: string): Promise<void> => {
    const r = await roomOf(env, from);
    if (r?.exits.some((e) => e.dir === dir) === true) return;
    await mustCall(env, LAUNCH_KEY, "Dig", [from, dir, to, back], { maxDeposit: "3000000ugnot" });
  };
  await dig("portalhall", "east", "lab", "west");
  await dig("portalhall", "west", "hog", "east");
  await dig("portalhall", "mirror", "liar", "back");
  await dig("lab", "east", "crash", "west");
  await dig("liar", "clear", "lab", "");
  if ((await roomOf(env, "crash"))?.listed === true) await propose(env, "unlist", "crash", "E2E: an unlisted room.");
  if (((await accountOf(env.rpc, TRIAL_ADDRESS))?.ugnot ?? 0) < TRIAL_FUND_UGNOT) await sendCoins(env, LAUNCH_KEY, TRIAL_ADDRESS, TRIAL_FUND_UGNOT);

  const players: SeedPlayer[] = [];
  for (const name of names) {
    const address = await addKey(env, name);
    await sendCoins(env, LAUNCH_KEY, address, 50_000_000);
    await mustCall(env, name, "Join", [name], { maxDeposit: "500000ugnot" });
    players.push({ name, key: name, address });
  }
  return players;
}

export { TEST1_MNEMONIC as test1MnemonicForDevChainsOnly };
