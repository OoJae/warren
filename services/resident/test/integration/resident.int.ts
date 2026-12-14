// The resident end to end, against a local gnodev with the Warren launched
// and seeded (node web/e2e/support/dev-node.ts):
//
//   WARREN_RPC=http://127.0.0.1:26903 npm run test:integration -w @warren/resident
//
// 1. setup --auto with the defaults: a scripted resident, declared as kind
//    "scripted", model "none (scripted rules)", on a 7-day session.
// 2. It runs pinned to the Commons through the real CLI. A visitor joins and
//    is greeted, asks the way and is answered, asks again and the answer is
//    held by the day's pacing (the caps are set small so that it shows). A
//    SIGTERM stops it cleanly, with a last status line, exit 0.
// 3. A second resident declared as a model ("llm", "local-stub") runs against
//    a stub of the Messages API on this machine (no model is called): the
//    first call fails with a 500, and the resident says nothing that turn and
//    logs it; the next call answers and it speaks. With no credentials at all
//    it does not start (exit 14) and the stub hears nothing.
// 4. Each refuses to run as the other brain (exit 13): a label cannot lie.
// 4b. A third scripted resident, pinned, as judges would meet it: three
//    players join one after another and say nothing, and each is greeted
//    (the third too); the first asks "what is this place?" and is answered.
// 5. On chain: its says carry [AI]; every transaction is a Do signed by the
//    session key with gas = simulated x 1.2 and max_deposit 100000ugnot;
//    master-only calls are refused from the session key.
// 6. Two short sessions, roaming: one whose spend limit runs out (exit 11)
//    after it has looked around, and one that expires (exit 10, "SESSION
//    EXPIRED" in the log).
//
// Set RESIDENT_EVIDENCE=<file> to keep the CLI output and on-chain evidence.

import { spawn, spawnSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { GnoJSONRPCProvider, GnoWallet } from "@gnolang/gno-js-client";
import { TransactionEndpoint } from "@gnolang/tm2-js-client";
import {
  WarrenTxError, callMessage, createRpc, keySigner, newSessionKey, normalizeTxHash, type KeyPair, type MasterSigner, type Rpc,
} from "@warren/session-signer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { residentSender, gasFor } from "../../src/chain/sender.ts";
import { worldReader, type LogEntry, type WorldReader } from "../../src/chain/world.ts";
import { DEFAULT_LIMITS, isLocalRpc } from "../../src/config.ts";
import { allowance } from "../../src/limits.ts";
import { readState, sessionKeyOf, type ResidentState } from "../../src/state.ts";
import { decodeTx } from "../helpers.ts";

const RPC = process.env["WARREN_RPC"] ?? "";
const WORLD = "gno.land/r/nym-warren001/world/v1";
const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
// gnodev's public test1 key: local dev chains only.
const TEST1 = "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";

if (!isLocalRpc(RPC)) throw new Error("set WARREN_RPC to a local gnodev, e.g. http://127.0.0.1:26903 (this suite never talks to Onyx or mainnet)");

const suffix = Math.floor(Math.random() * 1e6).toString(36).padStart(4, "0");
const BOT = `wick${suffix}`;
const MODEL_BOT = `lamp${suffix}`;
const VISITOR = `ada${suffix}`;
const STUB_MODEL = "local-stub";

let dir = "";
let rpc: Rpc;
let reader: WorldReader;
const evidence: Record<string, unknown> = {};

/** The environment every CLI run gets: no Anthropic credentials of any kind. */
function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("ANTHROPIC_") && !k.startsWith("RESIDENT_")) env[k] = v;
  return { ...env, ...extra };
}

function cli(args: readonly string[], extra: Record<string, string> = {}): { code: number | null; out: string } {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: baseEnv(extra), encoding: "utf8", timeout: 240_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

/** A CLI run in the background: its output so far, a wait for a line, and its exit. */
function background(args: readonly string[], extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, [CLI, ...args], { env: baseEnv(extra), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (b: Buffer) => { out += b.toString("utf8"); });
  child.stderr.on("data", (b: Buffer) => { out += b.toString("utf8"); });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => { resolve(code); }));
  return {
    child,
    out: () => out,
    exited,
    async waitFor(re: RegExp, ms = 120_000): Promise<string> {
      const until = Date.now() + ms;
      for (;;) {
        const m = re.exec(out);
        if (m) return m[0];
        if (child.exitCode !== null) throw new Error(`exited (${String(child.exitCode)}) before ${String(re)}:\n${out}`);
        if (Date.now() > until) throw new Error(`timed out waiting for ${String(re)}:\n${out}`);
        await new Promise((r) => setTimeout(r, 250));
      }
    },
  };
}

async function fund(address: string, ugnot: number): Promise<void> {
  const w = await GnoWallet.fromMnemonic(TEST1);
  w.connect(await GnoJSONRPCProvider.create(RPC));
  await w.transferFunds(address, new Map([["ugnot", ugnot]]), TransactionEndpoint.BROADCAST_TX_COMMIT, { gas_wanted: 5_000_000n, gas_fee: "5000ugnot" });
}

async function setupBot(name: string, extra: readonly string[]): Promise<{ path: string; state: ResidentState; out: string }> {
  const path = join(dir, name, "state.json");
  const r = cli(["setup", "--network", "local", "--rpc", RPC, "--auto", "--state", path, "--name", name, "--operator", "resident integration test", ...extra]);
  if (r.code !== 0) throw new Error(`setup failed (${String(r.code)}):\n${r.out}`);
  return { path, state: await readState(path), out: r.out };
}

/** The raw transaction a hash names, decoded. */
async function rawTx(hash: string): Promise<ReturnType<typeof decodeTx>> {
  const res = await fetch(RPC, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { hash: normalizeTxHash(hash) } }),
  });
  const body = await res.json() as { result?: { tx?: string } };
  const b64 = body.result?.tx;
  if (!b64) throw new Error(`no tx ${hash}`);
  return decodeTx(Uint8Array.from(Buffer.from(b64, "base64")));
}

async function commonsLog(): Promise<readonly LogEntry[]> {
  return (await reader.room("commons"))?.log ?? [];
}

/** Waits until the Commons log has a line from `name` that matches. */
async function heard(name: string, re: RegExp, ms = 120_000): Promise<LogEntry> {
  const until = Date.now() + ms;
  for (;;) {
    const e = (await commonsLog()).find((x) => x.name === name && re.test(x.text));
    if (e) return e;
    if (Date.now() > until) throw new Error(`no line from ${name} matching ${String(re)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/**
 * A newcomer window (in blocks) that takes in the visitor and no one who
 * joined before it: on a chain used by earlier runs, their visitors are
 * still in the Commons.
 */
async function newcomerWindow(): Promise<number> {
  const height = (await rpc.status()).height;
  const mine = (await reader.player(VISITOR))?.joined ?? 0;
  let before = 0;
  for (const p of (await reader.room("commons"))?.here ?? []) {
    if (p.name === VISITOR || p.agent) continue;
    const j = (await reader.player(p.name))?.joined ?? 0;
    if (j < mine && j > before) before = j;
  }
  const blocks = height - mine + 2;
  if (height - before <= blocks) throw new Error(`cannot tell ${VISITOR} from a player who joined at ${String(before)}`);
  return blocks;
}

/** A daily command cap that leaves room for exactly `n` replies at this time of day (pinned: all kept for replies). */
function capFor(n: number): number {
  for (let cap = n; cap < 10_000; cap++) {
    if (allowance({ ...DEFAULT_LIMITS, replyReserve: 1, dailyActions: cap }, "reply", Date.now() + 60_000).actions === n &&
      allowance({ ...DEFAULT_LIMITS, replyReserve: 1, dailyActions: cap }, "reply", Date.now() + 15 * 60_000).actions === n) return cap;
  }
  throw new Error("no cap");
}

/**
 * A stand-in for the Messages API on this machine. Message calls listed in
 * `fail` get a 500; the others a fixed answer. A model lookup (the start-up
 * check, GET /v1/models/{id}) is answered with that id and counted apart.
 */
function stubApi(fail: ReadonlySet<number>, answer: () => string): Promise<{ server: Server; url: string; calls: { n: number; status: number; at: string }[]; lookups: string[] }> {
  const calls: { n: number; status: number; at: string }[] = [];
  const lookups: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => { body += c.toString("utf8"); });
    req.on("end", () => {
      const lookup = req.method === "GET" ? /^\/v1\/models\/([^/?]+)/u.exec(req.url ?? "") : null;
      if (lookup) {
        const id = decodeURIComponent(lookup[1] ?? "");
        lookups.push(id);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "model", id, display_name: "local stub", created_at: "2026-01-01T00:00:00Z" }));
        return;
      }
      const n = calls.length + 1;
      const parsed = JSON.parse(body || "{}") as { model?: string };
      if (fail.has(n)) {
        calls.push({ n, status: 500, at: new Date().toISOString() });
        res.writeHead(500, { "content-type": "application/json", "x-should-retry": "false" });
        res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "stub: a simulated server error" } }));
        return;
      }
      calls.push({ n, status: 200, at: new Date().toISOString() });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: `msg_stub_${String(n)}`, type: "message", role: "assistant", model: parsed.model ?? STUB_MODEL,
        content: [{ type: "text", text: JSON.stringify({ command: answer(), travelogue: "" }) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const a = server.address();
      const port = typeof a === "object" && a ? a.port : 0;
      resolve({ server, url: `http://127.0.0.1:${String(port)}`, calls, lookups });
    });
  });
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "resident-int-"));
  rpc = createRpc(RPC);
  reader = worldReader(rpc, WORLD);
  const st = await rpc.status();
  if (st.chainId !== "dev") throw new Error(`not a gnodev chain: ${st.chainId}`);
});

afterAll(async () => {
  const file = process.env["RESIDENT_EVIDENCE"];
  const text = JSON.stringify(evidence, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
  if (file) await writeFile(file, `${text}\n`);
  else process.stdout.write(`\n--- evidence ---\n${text}\n`);
  if (dir !== "") await rm(dir, { recursive: true, force: true });
});

describe("a resident on a local gnodev", () => {
  let bot: { path: string; state: ResidentState; out: string };
  let visitorKey: KeyPair;
  let visitor: MasterSigner;
  const say = async (text: string): Promise<void> => {
    await visitor.send([callMessage(visitorKey.address, WORLD, "Do", [`say ${text}`])], "");
  };

  it("setup --auto with the defaults: declared as scripted, on a 7-day session; the state file holds only the session key", async () => {
    bot = await setupBot(BOT, []);
    expect(bot.out).toContain("(mode 600)");
    expect(bot.out).toContain('It will be declared as kind "scripted", model "none (scripted rules)": run it with --brain scripted. The session lasts 7d.');
    expect((await stat(bot.path)).mode & 0o777).toBe(0o600);
    expect(await readFile(bot.path, "utf8")).not.toMatch(/mnemonic|source bonus/u);
    expect(bot.state.session.address).not.toBe(bot.state.master);

    const p = await reader.player(bot.state.master ?? "");
    expect(p?.resident).toMatchObject({ kind: "scripted", model: "none (scripted rules)", operator: "resident integration test", session: bot.state.session.address });
    const s = await rpc.session(bot.state.master ?? "", bot.state.session.address);
    expect(s).toMatchObject({ spendLimit: 2_000_000n, spendPeriod: 86_400, allowPaths: [`vm/exec:${WORLD}`] });
    const left = (s?.expiresAt ?? 0) - Date.now() / 1000;
    expect(left).toBeGreaterThan(7 * 86_400 - 600);
    expect(left).toBeLessThanOrEqual(7 * 86_400 + 60);
    evidence["declared"] = p?.resident;
    evidence["session"] = { expiresAt: new Date((s?.expiresAt ?? 0) * 1000).toISOString(), spendLimit: s?.spendLimit, spendPeriod: s?.spendPeriod, allowPaths: s?.allowPaths };

    const status = cli(["status", "--state", bot.path, "--pin", "commons"]);
    evidence["statusOutput"] = status.out;
    expect(status.code, status.out).toBe(0);
    expect(status.out).toContain("ready     yes");
    expect(status.out).toContain("label     matches --brain scripted");
    expect(status.out).toContain("pin       commons: it stands there");
  });

  it("pinned to the Commons: greets a newcomer, answers the question, holds the next answer for the day's pacing, and stops on SIGTERM", async () => {
    visitorKey = newSessionKey();
    await fund(visitorKey.address, 5_000_000);
    visitor = keySigner(rpc, "dev", visitorKey);
    await visitor.send([callMessage(visitorKey.address, WORLD, "Join", [VISITOR])], "");

    // Room for two replies now: the greeting and one answer. Only the visitor is a newcomer:
    // the seeded players (and visitors of earlier runs on this chain) joined before it.
    const cap = capFor(2);
    const run = background(["run", "--state", bot.path, "--pin", "commons", "--min-interval", "2", "--max-interval", "3", "--poll", "1", "--status-every", "1m"], {
      RESIDENT_DAILY_ACTIONS: String(cap), RESIDENT_NEWCOMER_BLOCKS: String(await newcomerWindow()),
    });
    try {
      await run.waitFor(/status: .*pinned to commons, standing in commons; session expires/u);
      const greeting = await heard(BOT, new RegExp(`^Welcome to the Warren, ${VISITOR}!`, "u"));
      expect(greeting.agent).toBe(true);

      await say(`${BOT}, where can I go from here?`);
      const answer = await heard(BOT, new RegExp(`^${VISITOR}, from The Commons the ways are: south`, "u"));
      expect(answer.agent).toBe(true);
      // What the visitor sees: the [AI] label on what it said.
      const look = await visitor.send([callMessage(visitorKey.address, WORLD, "Do", ["look"])], "");
      evidence["visitorHears"] = look.returns[0] ?? "";
      expect(look.returns[0] ?? "").toContain(`${BOT} [AI] says: ${VISITOR}, from The Commons the ways are:`);

      await say(`${BOT}, how do I get to the library?`);
      // (The seeded players' questions, which it has nothing to say to, wait with it.)
      const hold = await run.waitFor(/holding \d+ questions?: the share kept for replies is used for now; room for one more command at \d\d:\d\d UTC/u);
      evidence["pacingHold"] = hold;
    } finally {
      run.child.kill("SIGTERM");
    }
    const code = await run.exited;
    evidence["pinnedRun"] = run.out();
    evidence["pinnedRunCap"] = cap;
    expect(code, run.out()).toBe(0);
    expect(run.out()).toMatch(/SIGTERM: stopping after the current step/u);
    expect(run.out()).toMatch(/stopped \(aborted\): asked to stop \(SIGTERM\)/u);
    expect(run.out().trimEnd().split("\n").at(-2)).toMatch(/\] status: /u);
    expect(run.out()).toMatch(/exit 0 \(aborted\)$/mu);
    // Only two lines were said: the third answer was held, not sent.
    const mine = (await commonsLog()).filter((e) => e.name === BOT);
    expect(mine.map((e) => e.text)).toHaveLength(2);
    expect(mine.some((e) => /library/iu.test(e.text))).toBe(false);
  });

  it("every transaction was a Do signed by the session key, gas = simulated x 1.2, max_deposit the resident's cap", async () => {
    const lines = (await readFile(join(dir, BOT, "data", "journal.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    const acts = lines.filter((l) => l["kind"] === "act");
    expect(acts).toHaveLength(2);
    expect(acts.map((a) => a["pool"])).toEqual(["reply", "reply"]);
    const sessionKey = sessionKeyOf(bot.state);
    const txs: unknown[] = [];
    for (const a of acts) {
      const hash = String(a["hash"]);
      const tx = await rawTx(hash);
      const simulated = BigInt(String(a["gasSimulated"]));
      expect(tx.gasWanted).toBe(gasFor(simulated));
      expect(tx.calls).toHaveLength(1);
      expect(tx.calls[0]).toMatchObject({ caller: bot.state.master, pkg_path: WORLD, func: "Do", args: [a["command"]], max_deposit: "100000ugnot", send: "" });
      expect(tx.sessionAddr).toBe(sessionKey.address);
      expect(Buffer.from(tx.pub).equals(Buffer.from(sessionKey.pub))).toBe(true);
      txs.push({ command: a["command"], hash, height: a["height"], gasSimulated: simulated.toString(), gasWanted: tx.gasWanted.toString(), fee: tx.gasFee, maxDeposit: tx.calls[0]?.max_deposit, sessionAddr: tx.sessionAddr });
    }
    evidence["transactions"] = txs;
    expect(lines.filter((l) => l["kind"] === "paced").length).toBeGreaterThan(0);
  });

  it("a resident declared as a model: a failed model call is silence and a log line; the next call speaks", async () => {
    // Stub calls: 1 is the newcomer greeting (fails: 500), 2 is the same situation offered again (answers).
    const stub = await stubApi(new Set([1]), () => `say Welcome to the Warren, ${VISITOR}. Try help.`);
    try {
      const m = await setupBot(MODEL_BOT, ["--brain", "claude", "--model", STUB_MODEL]);
      expect(m.out).toContain(`It will be declared as kind "llm", model "${STUB_MODEL}": run it with --brain claude --model ${STUB_MODEL}.`);
      expect(m.out).toContain(`run --state ${m.path} --brain claude --model ${STUB_MODEL} --pin commons`);
      expect((await reader.player(m.state.master ?? ""))?.resident).toMatchObject({ kind: "llm", model: STUB_MODEL });

      // It will not run the script under a model's label, and the scripted resident will not run as a model.
      const wrong = cli(["run", "--state", m.path, "--brain", "scripted", "--max-runtime", "1m"]);
      evidence["labelMismatchScripted"] = wrong.out;
      expect(wrong.code, wrong.out).toBe(13);
      expect(wrong.out).toMatch(/not starting \(label-mismatch\): .*declared kind "llm", model "local-stub"; about to run as kind "scripted", model "none \(scripted rules\)"/u);
      const wrong2 = cli(["run", "--state", bot.path, "--brain", "claude", "--max-runtime", "1m"], { ANTHROPIC_API_KEY: "not-a-key", ANTHROPIC_BASE_URL: stub.url, RESIDENT_MODEL: STUB_MODEL });
      expect(wrong2.code, wrong2.out).toBe(13);
      expect(stub.calls).toHaveLength(0); // refused before any model call
      expect(stub.lookups).toHaveLength(0);

      // No credentials of any kind (no key, and a config directory with no profile in it): it does
      // not start, and says why, before anyone arrives; the stub hears nothing.
      const nokey = cli(["run", "--state", m.path, "--brain", "claude", "--model", STUB_MODEL, "--pin", "commons", "--max-runtime", "1m"], {
        ANTHROPIC_BASE_URL: stub.url, ANTHROPIC_CONFIG_DIR: join(dir, "no-anthropic-config"),
      });
      evidence["noCredentialsRun"] = nokey.out;
      expect(nokey.code, nokey.out).toBe(14);
      expect(nokey.out).toMatch(/not starting \(model-unavailable\): the model cannot be used: no Anthropic credentials found/u);
      expect(stub.calls).toHaveLength(0);
      expect(stub.lookups).toHaveLength(0);

      // The visitor is still a newcomer; the seeded players, who joined long before, are not.
      const run = background(["run", "--state", m.path, "--brain", "claude", "--model", STUB_MODEL, "--pin", "commons", "--min-interval", "2", "--max-interval", "3", "--poll", "1"], {
        ANTHROPIC_API_KEY: "not-a-key", ANTHROPIC_BASE_URL: stub.url, RESIDENT_NEWCOMER_BLOCKS: String(await newcomerWindow()),
      });
      try {
        const failed = await run.waitFor(new RegExp(`model failed \\(transient\\): API error 500; ${MODEL_BOT} says nothing this turn`, "u"));
        evidence["modelFailureLine"] = failed;
        const spoke = await heard(MODEL_BOT, new RegExp(`^Welcome to the Warren, ${VISITOR}\\. Try help\\.$`, "u"));
        expect(spoke.agent).toBe(true);
      } finally {
        run.child.kill("SIGINT");
      }
      expect(await run.exited).toBe(0);
      evidence["modelRun"] = run.out();
      evidence["stubCalls"] = stub.calls;
      evidence["stubLookups"] = stub.lookups;
      expect(stub.lookups).toEqual([STUB_MODEL]); // the start-up check, once
      const journal = (await readFile(join(dir, MODEL_BOT, "data", "journal.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
      const fail = journal.findIndex((l) => l["kind"] === "model-failure");
      const act = journal.findIndex((l) => l["kind"] === "act");
      expect(fail).toBeGreaterThanOrEqual(0);
      expect(journal[fail]).toMatchObject({ failure: "transient", reason: "API error 500", source: STUB_MODEL });
      expect(act).toBeGreaterThan(fail);
      // It said exactly one line, after the failure: nothing stood in for the model.
      expect((await commonsLog()).filter((e) => e.name === MODEL_BOT)).toHaveLength(1);
      expect(run.out()).toMatch(/; 2 of 360 model calls today;/u);
    } finally {
      stub.server.close();
    }
  });

  it("pinned, as judges would meet it: each silent newcomer is greeted, the third too, and 'what is this place?' is answered", async () => {
    const host = await setupBot(`host${suffix}`, []);
    const judges = ["ja", "jb", "jc"].map((j) => `${j}${suffix}`);
    // Newcomers are players who joined within this many blocks. Move the chain on until every
    // player already here joined longer ago than that: only the judges are newcomers.
    const window = 30;
    for (let i = 0; i < 80; i++) {
      const height = (await rpc.status()).height;
      let newest = 0;
      for (const p of (await reader.room("commons"))?.here ?? []) {
        if (p.agent) continue;
        newest = Math.max(newest, (await reader.player(p.name))?.joined ?? 0);
      }
      if (height - newest > window + 5) break;
      await fund(newSessionKey().address, 1);
    }
    const run = background(["run", "--state", host.path, "--pin", "commons", "--min-interval", "2", "--max-interval", "3", "--poll", "1"], {
      RESIDENT_NEWCOMER_BLOCKS: String(window),
    });
    const signers: MasterSigner[] = [];
    try {
      await run.waitFor(/status: .*pinned to commons, standing in commons/u);
      for (const j of judges) {
        const k = newSessionKey();
        await fund(k.address, 5_000_000);
        const signer = keySigner(rpc, "dev", k);
        await signer.send([callMessage(k.address, WORLD, "Join", [j])], "");
        signers.push(signer);
        // Each says nothing: no line of theirs breaks the resident's run of greetings.
        const greeted = await heard(host.state.name, new RegExp(`^Welcome to the Warren, ${j}!`, "u"));
        expect(greeted.agent).toBe(true);
      }
      const first = signers[0];
      const ja = judges[0] ?? "";
      if (!first) throw new Error("no judge");
      await first.send([callMessage(first.address, WORLD, "Do", ["say what is this place?"])], "");
      const answer = await heard(host.state.name, new RegExp(`^${ja}, you are in The Commons\\. A long hall of warm brick`, "u"));
      evidence["judgeAnswer"] = answer.text;
    } finally {
      run.child.kill("SIGTERM");
    }
    expect(await run.exited, run.out()).toBe(0);
    evidence["judgesRun"] = run.out();
    const said = (await commonsLog()).filter((e) => e.name === host.state.name).map((e) => e.text);
    expect(said).toHaveLength(4);
    expect(said.filter((t) => t.startsWith("Welcome to the Warren, "))).toHaveLength(3);
  });

  it("master-only calls are refused from the session key", async () => {
    const key = sessionKeyOf(bot.state);
    const sender = residentSender({ rpc, chainId: "dev", master: bot.state.master ?? "", world: WORLD, key, limits: { maxDepositUgnot: 100_000n, maxFeeUgnot: 50_000n } });
    const refusals: Record<string, string> = {};
    for (const [func, args] of [["Leave", []], ["DeclareResident", [key.address, "llm", "other", "someone"]]] as const) {
      const e = await sender.probe(func, args).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(WarrenTxError);
      expect((e as WarrenTxError).worldText ?? (e as WarrenTxError).detail).toMatch(/a session key cannot do this; sign with your main key/u);
      refusals[func] = (e as WarrenTxError).worldText ?? (e as WarrenTxError).detail;
    }
    const give = await sender.act(`give lamp to ${VISITOR}`).then(() => null, (x: unknown) => x);
    expect((give as WarrenTxError).worldText ?? "").toMatch(/a session key cannot do this/u);
    refusals["Do(give)"] = (give as WarrenTxError).worldText ?? "";
    evidence["refusals"] = refusals;
  });

  it("stops cleanly (exit 11) when the session's spend limit is used up", async () => {
    const small = await setupBot(`coin${suffix}`, ["--spend-limit", "40000", "--spend-period", "0", "--expires", "1h"]);
    const r = cli(["run", "--state", small.path, "--min-interval", "1", "--max-interval", "1", "--poll", "1", "--wander-after", "1", "--max-runtime", "3m"]);
    evidence["spendLimitRun"] = r.out;
    expect(r.code, r.out).toBe(11);
    expect(r.out).toMatch(/stopped \(spend-limit\)/u);
    // It roamed (no --pin): only a roaming resident is offered a first look around ("startup").
    // With no one waiting, that look is its first command, from its own share; but earlier tests
    // leave visitors in the Commons who asked lately, and people are answered first, from the replies.
    const acts = (await readFile(join(dir, `coin${suffix}`, "data", "journal.jsonl"), "utf8")).trim().split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l["kind"] === "act");
    const first = acts[0] ?? {};
    const triggers = Array.isArray(first["triggers"]) ? (first["triggers"] as string[]) : [];
    expect(triggers).toContain("startup");
    expect(first).toMatchObject(triggers.includes("question") || triggers.includes("newcomer") ? { pool: "reply" } : { command: "look", pool: "own" });
    evidence["roamingActs"] = acts.map((a) => a["command"]);
  });

  it("stops (exit 10) when the session expires, and says so plainly", async () => {
    const brief = await setupBot(`dusk${suffix}`, ["--expires", "60s"]);
    const r = cli(["run", "--state", brief.path, "--min-interval", "5", "--max-interval", "5", "--poll", "2", "--wander-after", "10", "--max-runtime", "3m"]);
    evidence["expiryRun"] = r.out;
    expect(r.code, r.out).toBe(10);
    expect(r.out).toMatch(/SESSION EXPIRED: The session expired at /u);
    expect(r.out).toMatch(/stopped \(session-expired\)/u);
    expect(r.out).toMatch(/exit 10 \(session-expired\)$/mu);
  });
});
