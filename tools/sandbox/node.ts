// The sandbox's node: gnodev in staging mode, bound to the local host, then
// the Warren launched on it with tools/launch.sh and the seeded rooms
// deployed, the way web/e2e/support/dev-node.ts does for development, with
// these differences:
//
//   - staging, not local: no lazy loader, which in local mode reloads the
//     whole node (replaying every transaction) when any query names an
//     example package it has not loaded yet; no /reset or /reload; no
//     file watcher. -no-examples, with only the example packages the Warren
//     imports (and theirs) copied into an extra root, so no example realm
//     with a hard-coded admin is on the chain.
//   - -no-web: gnoweb is not run; the proxy serves the sandbox's own page.
//   - a chain id of its own for each run (chainid.ts; never "dev", which
//     Adena maps to 127.0.0.1:26657), a launch key made here instead of
//     gnodev's public test1, and test1's premine cut to 1 ugnot
//     (-add-account test1=1ugnot); the admin and the faucet are the only
//     funded accounts.
//   - -max-gas maxTxGas (default 500,000,000; Onyx and gnoland-1 allow
//     3,000,000,000 a block), so that the chain itself refuses a bigger
//     transaction, and gnokey, which simulates at the block limit it reads
//     from consensus_params, stays under the proxy's cap.
//
// All state is in memory: stopping the node is the reset.

import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Gnokey, STEWARDS, TEST1, WORLD, abci, qeval, run } from "./chain.ts";
import type { Config } from "./config.ts";

/** The example packages the Warren imports (tools/launch.sh, "Local"). */
export const WARREN_EXAMPLES = [
  "gno.land/p/nt/avl/v0", "gno.land/p/nt/seqid/v0", "gno.land/p/nt/ufmt/v0", "gno.land/p/nt/mux/v0",
  "gno.land/p/nt/testutils/v0", "gno.land/p/nt/markdown/foreign/v0", "gno.land/p/moul/txlink/v0",
] as const;

export const ADMIN_KEY = "sandbox-admin";
export const FAUCET_KEY = "sandbox-faucet";

export interface Keys {
  readonly admin: string;
  readonly faucet: string;
  readonly gnokey: Gnokey;
  /** the gnokey home these keys are in, and their password file */
  readonly home: string;
  readonly pass: string;
}

export interface Paths {
  /** one gnokey home per reset under it */
  readonly keys: string;
  readonly examples: string;
  readonly node: string;
  readonly logs: string;
}

export function pathsOf(cfg: Config): Paths {
  return {
    keys: join(cfg.stateDir, "keys"),
    examples: join(cfg.stateDir, "examples"),
    node: join(cfg.stateDir, "node"),
    logs: join(cfg.stateDir, "logs"),
  };
}

export function rpcUrl(cfg: Config): string {
  return `http://127.0.0.1:${String(cfg.rpcPort)}`;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** GNOROOT: the setting, else what gno (beside gnodev) reports. */
export async function gnoRoot(cfg: Config): Promise<string> {
  if (cfg.gnoroot !== "") return cfg.gnoroot;
  const gno = join(cfg.gnodev, "..", "gno");
  const r = await run(gno, ["env", "GNOROOT"], "");
  const root = r.out.trim().replace(/^GNOROOT=/u, "").replace(/^"|"$/gu, "");
  if (r.code !== 0 || root === "") throw new Error("set GNOROOT: gno env GNOROOT gave nothing");
  return root;
}

/** The import paths a package's non-test files name. */
async function importsOf(dir: string): Promise<string[]> {
  const out = new Set<string>();
  for (const f of await readdir(dir)) {
    if (!f.endsWith(".gno") || f.endsWith("_test.gno") || f.endsWith("_filetest.gno")) continue;
    for (const m of (await readFile(join(dir, f), "utf8")).matchAll(/"(gno\.land\/[a-z0-9_./-]+)"/gu)) {
      if (m[1] !== undefined) out.add(m[1]);
    }
  }
  return [...out];
}

/**
 * Copies WARREN_EXAMPLES and every example package they import into
 * `into`, without test files (their imports would have to be loaded too).
 * Returns the package paths. Only pure packages (p/) are taken.
 */
export async function copyExamples(gnoroot: string, into: string): Promise<string[]> {
  await rm(into, { recursive: true, force: true });
  const seen = new Set<string>();
  const todo: string[] = [...WARREN_EXAMPLES];
  for (let p = todo.pop(); p !== undefined; p = todo.pop()) {
    if (seen.has(p)) continue;
    if (!p.startsWith("gno.land/p/")) throw new Error(`the Warren's examples import a realm, ${p}: refusing to preload it`);
    seen.add(p);
    const src = join(gnoroot, "examples", p);
    const dst = join(into, p);
    await mkdir(dst, { recursive: true });
    for (const f of await readdir(src)) {
      if (f === "gnomod.toml" || (f.endsWith(".gno") && !f.endsWith("_test.gno") && !f.endsWith("_filetest.gno"))) {
        await cp(join(src, f), join(dst, f));
      }
    }
    todo.push(...(await importsOf(src)).filter((q) => !seen.has(q)));
  }
  return [...seen].sort();
}

/**
 * New admin and faucet keys for one run of the chain, signing under that
 * run's chain id, in a gnokey home of their own (keys/<generation>, 0700)
 * with a random password (0600); every other generation's home is deleted.
 * The admin's and faucet's account numbers and sequence numbers repeat
 * from one reset to the next, so with the same keys under the same chain id
 * anyone could broadcast yesterday's faucet drips again, from the public
 * blocks, past the faucet's limits, or replay the admin's transactions to
 * push its own out of sequence. Each run's own chain id (chainid.ts) is
 * enough to stop that; the keys are new as well, so that an old drip is
 * also signed by a key with no account on the new chain.
 */
export async function freshKeys(cfg: Config, generation: string, chainId: string): Promise<Keys> {
  const p = pathsOf(cfg);
  await mkdir(p.keys, { recursive: true, mode: 0o700 });
  await chmod(p.keys, 0o700);
  for (const old of await readdir(p.keys)) {
    if (old !== generation) await rm(join(p.keys, old), { recursive: true, force: true });
  }
  const home = join(p.keys, generation);
  const pass = join(home, "password");
  await rm(home, { recursive: true, force: true });
  await mkdir(home, { recursive: true, mode: 0o700 });
  await writeFile(pass, randomBytes(24).toString("hex"), { mode: 0o600 });
  await chmod(pass, 0o600);
  const gnokey = new Gnokey({ bin: cfg.gnokey, home, chainId, rpc: rpcUrl(cfg), passFile: pass });
  const admin = await gnokey.addKey(ADMIN_KEY);
  const faucet = await gnokey.addKey(FAUCET_KEY);
  return { admin, faucet, gnokey, home, pass };
}

export interface NodeHandle {
  readonly child: ChildProcess;
  readonly log: string;
  readonly exited: Promise<number | null>;
}

/** The gnodev arguments for a run under `chainId`, for the README and the tests. */
export function gnodevArgs(cfg: Config, keys: { admin: string; faucet: string }, gnoroot: string, chainId: string): string[] {
  const p = pathsOf(cfg);
  return [
    "staging",
    "-root", gnoroot,
    "-no-examples", "-extra-root", p.examples,
    "-no-watch", "-no-web",
    "-chain-id", chainId,
    "-max-gas", cfg.maxTxGas.toString(),
    // an empty key home: gnodev premines every key it finds there
    "-home", join(p.node, "gnohome"),
    "-node-rpc-listener", `127.0.0.1:${String(cfg.rpcPort)}`,
    "-add-account", `${TEST1}=1ugnot`,
    "-add-account", `${keys.admin}=${cfg.adminUgnot.toString()}ugnot`,
    "-add-account", `${keys.faucet}=${cfg.floatUgnot.toString()}ugnot`,
    "-deploy-key", keys.admin,
  ];
}

/** Keeps the previous log as <name>.1. */
async function freshLog(dir: string, name: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const f = join(dir, name);
  if (await exists(f)) await rename(f, `${f}.1`);
  return f;
}

/** Starts gnodev under `chainId` from the state directory (outside any gno workspace), with a fresh copy of the examples. */
export async function startNode(cfg: Config, keys: { admin: string; faucet: string }, chainId: string): Promise<NodeHandle> {
  const p = pathsOf(cfg);
  const root = await gnoRoot(cfg);
  await copyExamples(root, p.examples);
  await rm(p.node, { recursive: true, force: true });
  await mkdir(join(p.node, "gnohome"), { recursive: true });
  const log = await freshLog(p.logs, "gnodev.log");
  const out = createWriteStream(log);
  const child = spawn(cfg.gnodev, gnodevArgs(cfg, keys, root, chainId), { cwd: p.node, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  const exited = new Promise<number | null>((ok) => child.on("exit", (code) => { ok(code); }));
  return { child, log, exited };
}

export async function stopNode(h: NodeHandle): Promise<void> {
  if (h.child.exitCode !== null || h.child.signalCode !== null) return;
  h.child.kill("SIGTERM");
  const t = setTimeout(() => h.child.kill("SIGKILL"), 10_000);
  await h.exited;
  clearTimeout(t);
}

/**
 * True when tools/launch.sh stopped on a transaction whose own output says
 * it went through ("... failed:" followed by gnokey's "OK!"). An earlier
 * tools/chain.sh tested gnokey's output with `printf ... | grep -q '^OK!'`
 * under `set -o pipefail`: when grep exited on the match before printf had
 * written the rest, printf's write failed and the pipeline counted as
 * failed. On one machine that stopped 3 of 3 launches run from the sandbox,
 * each at a different addpkg. tools/chain.sh now tests gnokey's output with
 * here-strings and readers that read all their input, so it no longer
 * misreads a passing transaction that way. This check stays as a guard: the
 * launch is safe to run again (it skips what is done), so a run that still
 * stops like this is run again.
 */
export function misreadSuccess(out: string): boolean {
  return /failed:\n(?:[^\n]*\n){0,2}OK!\n/u.test(out);
}

/** Runs tools/launch.sh as the admin, under the run's chain id (the admin's gnokey's; gnokey-chainid.sh); returns how many runs it took. */
export async function launch(cfg: Config, keys: Keys, log: (line: string) => void = () => undefined): Promise<number> {
  const p = pathsOf(cfg);
  const file = await freshLog(p.logs, "launch.log");
  let all = "";
  for (let runs = 1; ; runs++) {
    const r = await run("bash", [join(cfg.repoRoot, "tools/launch.sh"), "-n", "local", "-k", ADMIN_KEY, "-H", keys.home, "-T"], "", 1_800_000, {
      ...process.env,
      WARREN_RPC: rpcUrl(cfg),
      WARREN_WEB: "http://127.0.0.1:0",
      WARREN_PASSFILE: keys.pass,
      // an addpkg's simulation asks for 2,000,000,000 gas by default, over this chain's block limit
      WARREN_SIM_GAS: cfg.maxTxGas.toString(),
      GNOKEY: join(cfg.repoRoot, "tools/sandbox/gnokey-chainid.sh"),
      SANDBOX_GNOKEY: cfg.gnokey,
      SANDBOX_RUN_CHAIN_ID: keys.gnokey.chainId,
    });
    all += `${runs > 1 ? `\n# run ${String(runs)}\n` : ""}${r.out}`;
    await writeFile(file, all);
    if (r.code === 0) {
      const w = JSON.parse(await qeval(rpcUrl(cfg), "WorldJSON()")) as { policy: string; admin: string };
      if (w.policy !== STEWARDS) throw new Error(`after the launch the world is governed by ${w.policy}, not the stewards`);
      return runs;
    }
    if (!misreadSuccess(r.out) || runs >= 12) throw new Error(`tools/launch.sh failed (see ${file}): ${r.out.slice(-600)}`);
    const step = /^ {3}(\S.*) failed:$/mu.exec(r.out)?.[1] ?? "a step";
    log(`launch: run ${String(runs)} stopped after ${step} although gnokey said OK!; running it again`);
  }
}

/** A world read: the room by slug or path, or null. */
export async function roomOf(cfg: Config, ref: string): Promise<{ path: string; slug: string; listed: boolean; owner: string; exits: { dir: string; slug: string }[] } | null> {
  return JSON.parse(await qeval(rpcUrl(cfg), `RoomJSON(${JSON.stringify(ref)})`)) as never;
}

/** Whether a package is live on the node. */
export async function hasPackage(cfg: Config, path: string): Promise<boolean> {
  try {
    const meta = JSON.parse(await abci(rpcUrl(cfg), "vm/qpkgmeta_json", path)) as { status?: string };
    return meta.status === "live";
  } catch {
    return false;
  }
}

export { WORLD };
