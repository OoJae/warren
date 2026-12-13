// The resident end to end, against a local gnodev with the Warren launched
// and seeded (node web/e2e/support/dev-node.ts):
//
//   WARREN_RPC=http://127.0.0.1:26903 npm run test:integration -w @warren/resident
//
// setup --auto (a throwaway master funded by gnodev's public test1 key),
// a visitor who joins and asks a question, then the scripted brain for a
// few turns through the real CLI. Checks on chain: the player is a declared
// AI resident, its says carry [AI] in what others see, its transactions are
// Do calls signed by the session key with gas = simulated x 1.2 and the
// resident's max_deposit, and master-only calls are refused from the
// session key. Then two short sessions: one whose spend limit runs out and
// one that expires; the CLI stops cleanly with exit 11 and 10.

import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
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
import { worldReader, type WorldReader } from "../../src/chain/world.ts";
import { isLocalRpc } from "../../src/config.ts";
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
const VISITOR = `ada${suffix}`;

let dir = "";
let rpc: Rpc;
let reader: WorldReader;

interface Cli {
  readonly code: number | null;
  readonly out: string;
}

function cli(args: readonly string[]): Cli {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env["ANTHROPIC_API_KEY"];
  delete env["ANTHROPIC_AUTH_TOKEN"];
  const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", timeout: 240_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

async function fund(address: string, ugnot: number): Promise<void> {
  const w = await GnoWallet.fromMnemonic(TEST1);
  w.connect(await GnoJSONRPCProvider.create(RPC));
  await w.transferFunds(address, new Map([["ugnot", ugnot]]), TransactionEndpoint.BROADCAST_TX_COMMIT, { gas_wanted: 5_000_000n, gas_fee: "5000ugnot" });
}

async function setupBot(name: string, extra: readonly string[]): Promise<{ path: string; state: ResidentState; out: string }> {
  const path = join(dir, name, "state.json");
  const r = cli(["setup", "--network", "local", "--rpc", RPC, "--auto", "--state", path, "--name", name, "--model", "scripted-lamplighter", "--operator", "resident integration test", ...extra]);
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

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "resident-int-"));
  rpc = createRpc(RPC);
  reader = worldReader(rpc, WORLD);
  const st = await rpc.status();
  if (st.chainId !== "dev") throw new Error(`not a gnodev chain: ${st.chainId}`);
});

afterAll(async () => {
  if (dir !== "") await rm(dir, { recursive: true, force: true });
});

describe("a resident on a local gnodev", () => {
  let bot: { path: string; state: ResidentState; out: string };
  let visitorKey: KeyPair;
  let visitor: MasterSigner;
  const evidence: Record<string, unknown> = {};

  it("setup --auto: one transaction joins, grants a tight session and declares the resident; the state file holds only the session key", async () => {
    bot = await setupBot(BOT, ["--spend-limit", "2000000", "--expires", "1h"]);
    expect(bot.out).toContain("(mode 600)");
    expect((await stat(bot.path)).mode & 0o777).toBe(0o600);
    const raw = await readFile(bot.path, "utf8");
    expect(raw).not.toMatch(/mnemonic|source bonus/u);
    expect(bot.state.master).toMatch(/^g1/u);
    expect(bot.state.session.address).not.toBe(bot.state.master);

    const p = await reader.player(bot.state.master ?? "");
    expect(p?.name).toBe(BOT);
    expect(p?.resident).toMatchObject({ kind: "llm", model: "scripted-lamplighter", operator: "resident integration test", session: bot.state.session.address });
    const s = await rpc.session(bot.state.master ?? "", bot.state.session.address);
    expect(s).toMatchObject({ spendLimit: 2_000_000n, spendPeriod: 86_400, allowPaths: [`vm/exec:${WORLD}`] });
    evidence["player"] = p;
    evidence["session"] = { ...s, spendLimit: s?.spendLimit.toString(), spendUsed: s?.spendUsed.toString() };

    const status = cli(["status", "--state", bot.path]);
    expect(status.code).toBe(0);
    expect(status.out).toContain("ready     yes");
    expect(status.out).toContain("(this key)");
  });

  it("a visitor sees the resident labelled [AI], and asks it the way", async () => {
    visitorKey = newSessionKey();
    await fund(visitorKey.address, 5_000_000);
    visitor = keySigner(rpc, "dev", visitorKey);
    await visitor.send([callMessage(visitorKey.address, WORLD, "Join", [VISITOR])], "");
    const look = await visitor.send([callMessage(visitorKey.address, WORLD, "Do", ["look"])], "");
    const lookText = look.returns[0] ?? "";
    evidence["visitorLookBefore"] = lookText;
    expect(lookText).toMatch(new RegExp(`Here: .*\\b${BOT} \\[AI\\]`, "u"));
    const room = await reader.room("commons");
    expect(room?.here).toContainEqual({ name: BOT, agent: true });
    await visitor.send([callMessage(visitorKey.address, WORLD, "Do", [`say ${BOT}, where can I go from here?`])], "");
  });

  it("runs the scripted brain for a few turns through the CLI", () => {
    const r = cli(["run", "--state", bot.path, "--brain", "scripted", "--max-actions", "4", "--min-interval", "1", "--max-interval", "2", "--poll", "1", "--wander-after", "6"]);
    evidence["runOutput"] = r.out;
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("stopped (done): sent 4 commands");
  });

  it("its says carry [AI] on chain and in what the visitor hears", async () => {
    const room = await reader.room("commons");
    const mine = room?.log.filter((e) => e.name === BOT) ?? [];
    expect(mine.length).toBeGreaterThan(0);
    for (const e of mine) expect(e.agent).toBe(true);
    // Seeded players asked things before; the visitor's question gets its own answer.
    const answer = mine.find((e) => e.kind === "say" && e.text.startsWith(`${VISITOR},`));
    expect(answer?.text).toMatch(new RegExp(`^${VISITOR}, from The Commons the ways are: south`, "u"));
    evidence["commonsLog"] = mine;

    const look = await visitor.send([callMessage(visitorKey.address, WORLD, "Do", ["look"])], "");
    const heard = look.returns[0] ?? "";
    evidence["visitorHears"] = heard;
    expect(heard).toContain(`${BOT} [AI] says: ${VISITOR}, from The Commons the ways are:`);
  });

  it("every transaction was a Do signed by the session key, gas = simulated x 1.2, max_deposit the resident's cap", async () => {
    const lines = (await readFile(join(dir, BOT, "data", "journal.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    const acts = lines.filter((l) => l["kind"] === "act");
    expect(acts).toHaveLength(4);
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
      const landed = await rpc.txByHash(hash);
      expect(landed?.gasWanted).toBe(tx.gasWanted);
      txs.push({ command: a["command"], hash, height: a["height"], gasSimulated: simulated.toString(), gasWanted: tx.gasWanted.toString(), gasUsed: String(a["gasUsed"]), fee: tx.gasFee, maxDeposit: tx.calls[0]?.max_deposit, sessionAddr: tx.sessionAddr });
    }
    evidence["transactions"] = txs;
    const travelogue = await readFile(join(dir, BOT, "data", "travelogue.md"), "utf8");
    expect(travelogue).toContain("The Commons");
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
    // The verb-level gate inside Do: give and drop are master-only too.
    const give = await sender.act(`give lamp to ${VISITOR}`).then(() => null, (x: unknown) => x);
    expect((give as WarrenTxError).worldText ?? "").toMatch(/a session key cannot do this/u);
    refusals["Do(give)"] = (give as WarrenTxError).worldText ?? "";
    evidence["refusals"] = refusals;
  });

  it("stops cleanly (exit 11) when the session's spend limit is used up", async () => {
    const small = await setupBot(`lamp${suffix}`, ["--spend-limit", "40000", "--spend-period", "0", "--expires", "1h"]);
    const r = cli(["run", "--state", small.path, "--brain", "scripted", "--min-interval", "1", "--max-interval", "1", "--poll", "1", "--wander-after", "1", "--max-runtime", "3m"]);
    evidence["spendLimitRun"] = r.out;
    expect(r.code, r.out).toBe(11);
    expect(r.out).toMatch(/stopped \(spend-limit\)/u);
  });

  it("stops cleanly (exit 10) when the session expires", async () => {
    const brief = await setupBot(`dusk${suffix}`, ["--expires", "60s"]);
    const r = cli(["run", "--state", brief.path, "--brain", "scripted", "--min-interval", "5", "--max-interval", "5", "--poll", "2", "--wander-after", "10", "--max-runtime", "3m"]);
    evidence["expiryRun"] = r.out;
    expect(r.code, r.out).toBe(10);
    expect(r.out).toMatch(/stopped \(session-expired\)/u);
  });

  afterAll(() => {
    // The evidence, for the report.
    process.stdout.write(`\n--- on-chain evidence ---\n${JSON.stringify(evidence, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
  });
});
