// Guest passes end to end, against a local gnodev with the Warren launched
// and seeded (node web/e2e/support/dev-node.ts):
//
//   WARREN_RPC=http://127.0.0.1:29557 npm run test:integration -w @warren/guestpass
//
// Optional: GUESTPASS_EVIDENCE=<file> writes every measured number as JSON.
// The dispenser listens on a free port the system picks; GUESTPASS_TEST_PORT
// (default 8794) is only handed to the `serve` that must refuse to start.
//
// Each block uses a fresh sponsor whose treasury test1 funds. Covered: the
// minting tool, a pass played from its code alone, and --out keeping the
// codes of passes lent before a failure; the Star Chart with a dispensed
// pass (full and staged); a key whose address is an account (refused before
// anything is spent, and, when it becomes one mid-lend, a staged account
// kept and the client charged); one client's simultaneous requests; the
// main-key verbs a guest key cannot use, and what one costs when broadcast
// by hand; the cap; expiry; return; recycling the same account, with an old
// guest's key and a stray session both dead; 16 expired sessions freed by
// the sweeper; a flag and a paid-elsewhere deposit ending the pass through
// the watcher, and a flag read late banning its sender, not the next guest;
// ten passes at once, with the books balanced against the chain;
// close --drain; the floor; and the dispenser's refusals.

import { spawnSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WarrenTxError, callMessage, grantMessage, newSessionKey, toBase64, type KeyPair } from "@warren/session-signer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GUEST_MEMO, parsePassCode, type Pass } from "../../src/codes.ts";
import { PoolError } from "../../src/pool.ts";
import { dispenser } from "../../src/server.ts";
import { watch } from "../../src/watch.ts";
import { revokeAllMsg, sendMsg } from "../../src/tx.ts";
import {
  CHAIN_ID, FULL, RPC, STAGED_REST, WORLD, callWith, chainPast, fund, guestSigner, handSigned, isLocalRpc, memoOf, play, refusal, rpc,
  sleep, test1Key, testPool, tick, type Row, type TestPool,
} from "./helpers.ts";

if (!isLocalRpc(RPC)) throw new Error("set WARREN_RPC to a local gnodev, e.g. http://127.0.0.1:34757 (this suite never talks to Onyx or mainnet)");

const PORT = Number(process.env["GUESTPASS_TEST_PORT"] ?? "8794");
/** The running dispenser's address (serve sets it; one block at a time). */
let BASE = "";
const MINT = fileURLToPath(new URL("../../../../tools/guestpass/mint.mts", import.meta.url));
const CLI = fileURLToPath(new URL("../../src/cli.ts", import.meta.url));
const evidence: Record<string, unknown> = {};
const G = 1_000_000n;

const sum = (rows: readonly Row[], k: "fee" | "deposit"): number => rows.reduce((x, r) => x + r[k], 0);
const maxGas = (rows: readonly Row[]): number => Math.max(...rows.map((r) => r.gasUsed));

async function post(path: string, body: unknown, client: string): Promise<{ status: number; body: Record<string, unknown>; retryAfter: string | null }> {
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-test-client": client }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown>, retryAfter: r.headers.get("retry-after") };
}

async function askPass(client: string, key: KeyPair = newSessionKey()): Promise<{ key: KeyPair; pass: Pass; token: string; status: number; body: Record<string, unknown>; retryAfter: string | null }> {
  const r = await post("/v1/pass", { pub: toBase64(key.pub) }, client);
  return { key, pass: r.body["pass"] as Pass, token: typeof r.body["returnToken"] === "string" ? r.body["returnToken"] : "", status: r.status, body: r.body, retryAfter: r.retryAfter };
}

async function serve(tp: TestPool): Promise<{ close(): Promise<void> }> {
  const server = dispenser(tp.pool, { allowOrigin: "", trustHeader: "x-test-client", salt: tp.pool.clientSalt }, (l) => { tp.logs.push(l); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  BASE = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return { close: () => new Promise<void>((ok) => { server.close(() => { ok(); }); }) };
}

beforeAll(async () => {
  const st = await rpc.status();
  if (st.chainId !== CHAIN_ID) throw new Error(`not a gnodev chain: ${st.chainId}`);
});

afterAll(async () => {
  const out = process.env["GUESTPASS_EVIDENCE"];
  if (out) await writeFile(out, `${JSON.stringify(evidence, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
});

describe("the minting tool", () => {
  let tp: TestPool;
  beforeAll(async () => { tp = await testPool({ size: 2 }, 5n * G); await tp.store.unlock(); });
  afterAll(async () => { await tp.close(); });

  it("lends a full pass and prints its code once; the code alone plays, inside the world only, and the pool's transaction carries the memo", async () => {
    const env = {
      ...process.env, GUESTPASS_NETWORK: "local", GUESTPASS_RPC: RPC, GUESTPASS_SPONSOR_FILE: join(tp.dir, "sponsor.mnemonic"),
      GUESTPASS_STATE: join(tp.dir, "state.json"), GUESTPASS_LIST: join(tp.dir, "pool.json"), GUESTPASS_ACCOUNTS: "2", GUESTPASS_FLOOR_UGNOT: "1000000",
    };
    const r = spawnSync(process.execPath, [MINT, "1", "--kind", "full", "--ttl", "1h", "--app", "http://127.0.0.1:5173/"], { env, encoding: "utf8", timeout: 120_000 });
    expect(r.status, r.stderr).toBe(0);
    const link = /http:\/\/127\.0\.0\.1:5173\/#guestpass=\S+/u.exec(r.stdout)?.[0] ?? "";
    expect(link).not.toBe("");
    expect(r.stdout).not.toMatch(/source bonus|mnemonic/iu);
    const code = parsePassCode(link);
    expect(code.chainId).toBe(CHAIN_ID);
    const s = await rpc.session(code.master, code.key.address);
    expect(s).toMatchObject({ allowPaths: [`vm/exec:${WORLD}`], spendLimit: 1_500_000n, spendPeriod: 0 });
    expect((s?.expiresAt ?? 0) - (await rpc.status()).time).toBeGreaterThan(3500);
    const { rows, replies } = await play(guestSigner(code.master, code.key), ["look"]);
    expect(replies[0]).toContain("Commons");
    expect(await memoOf(rows[0]?.hash ?? "")).toBe(GUEST_MEMO);
    // The state file names the pass but holds no key.
    const raw = await readFile(join(tp.dir, "state.json"), "utf8");
    expect(raw).toContain(code.key.address);
    expect(raw).not.toContain(Buffer.from(code.key.priv).toString("base64url"));
    const list = JSON.parse(await readFile(join(tp.dir, "pool.json"), "utf8")) as { accounts: string[]; treasury: string };
    expect(list.accounts).toContain(code.master);
    const grantTx = (JSON.parse(raw) as { slots: { lease: { grantTx: string } | null }[] }).slots.find((x) => x.lease)?.lease?.grantTx ?? "";
    expect(await memoOf(grantTx)).toBe(`${GUEST_MEMO}: lend`);
    evidence["mint"] = { stdoutLines: r.stdout.split("\n").length, session: s, lookGas: rows[0]?.gasUsed };
  });

  it("with --out, writes each code as its pass is lent, so a later failure loses none of them", async () => {
    const out = join(tp.dir, "codes.txt");
    const env = {
      ...process.env, GUESTPASS_NETWORK: "local", GUESTPASS_RPC: RPC, GUESTPASS_SPONSOR_FILE: join(tp.dir, "sponsor.mnemonic"),
      GUESTPASS_STATE: join(tp.dir, "state.json"), GUESTPASS_ACCOUNTS: "2", GUESTPASS_FLOOR_UGNOT: "1000000",
    };
    // Account 1 holds the pass the test above minted, so the second of these two finds no account.
    const r = spawnSync(process.execPath, [MINT, "2", "--kind", "full", "--ttl", "1h", "--out", out], { env, encoding: "utf8", timeout: 120_000 });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/1 of 2 passes were lent before this failure/u);
    expect(r.stderr).toMatch(/Every guest pass is in use/u);
    const lines = (await readFile(out, "utf8")).split("\n").filter((l) => l.trim().startsWith("wgp1."));
    expect(lines).toHaveLength(1);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    const code = parsePassCode(lines[0] ?? "");
    expect(await rpc.session(code.master, code.key.address)).not.toBeNull();
    expect(r.stdout).not.toContain(lines[0]?.trim() ?? "-");
  });
});

describe("a dispensed full pass", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  beforeAll(async () => { tp = await testPool({ size: 2, kind: "full", floorUgnot: 2n * G }, 6n * G); srv = await serve(tp); });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("plays the whole Star Chart from the Commons on the pool's money; the guest key has no account", async () => {
    const { key, pass, token, status } = await askPass("client-a");
    expect(status).toBe(201);
    expect(pass).toMatchObject({ chainId: CHAIN_ID, world: WORLD, kind: "full", start: "commons", spendLimit: "1500000", memo: GUEST_MEMO });
    expect(pass.name).toMatch(/^guest-[a-z0-9]{6}$/u);
    expect(token.length).toBeGreaterThan(20);
    const before = await rpc.account(pass.master);
    const { rows, replies } = await play(guestSigner(pass.master, key), FULL);
    expect(replies.join("\n")).toContain("chart");
    const p = await tp.chain.player(pass.master);
    expect(p?.solves).toBe(3);
    expect(p?.items).toContain("chart");
    expect(await rpc.account(key.address)).toBeNull();
    const s = await rpc.session(pass.master, key.address);
    const after = await rpc.account(pass.master);
    // The allowance counts fees and deposits as paid. Storage a command frees
    // (a room's log dropping old lines, on a chain that has been played on)
    // refunds its deposit to the pool account and does not lower spend_used,
    // so the account can lose a little less than the allowance used.
    const drop = (before?.ugnot ?? 0n) - (after?.ugnot ?? 0n);
    expect(drop).toBeLessThanOrEqual(s?.spendUsed ?? 0n);
    expect((s?.spendUsed ?? 0n) - drop).toBeLessThan(100_000n);
    expect(s?.spendUsed).toBeLessThan(1_500_000n);
    evidence["fullQuest"] = { commands: rows.length, spendUsed: s?.spendUsed, accountDrop: drop, fees: sum(rows, "fee"), deposits: sum(rows, "deposit"), maxGas: maxGas(rows), rows };

    // Return it early: one transaction revokes the session and Leaves.
    const r = await post("/v1/return", { id: pass.id, token }, "client-a");
    expect(r.status).toBe(200);
    expect(await rpc.sessions(pass.master)).toHaveLength(0);
    expect(await tp.chain.player(pass.master)).toBeNull();
    expect(await refusal(guestSigner(pass.master, key).simulate("Do", ["look"]))).toMatch(/session-missing/u);
    const closed = tp.pool.snapshot().closed.at(-1);
    expect(closed?.reason).toBe("returned");
    evidence["fullQuest.cycle"] = { burn: closed?.burn, spendUsed: closed?.spendUsed };
  });

  it("refuses a second pass to the same client, a reused key, and a wrong return token", async () => {
    const first = await askPass("client-b");
    expect(first.status).toBe(201);
    const again = await askPass("client-b");
    expect(again.status).toBe(429);
    expect(again.body["error"]).toBe("has-pass");
    const reused = await askPass("client-c", first.key);
    expect(reused.status).toBe(409);
    const wrong = await post("/v1/return", { id: first.pass.id, token: "not-the-token" }, "client-b");
    expect(wrong.status).toBe(403);
    expect((await post("/v1/return", { id: first.pass.id, token: first.token }, "client-b")).status).toBe(200);
    const later = await askPass("client-b");
    expect(later.status).toBe(429);
    expect(later.body["error"]).toBe("rate-limited");
    expect(Number(later.retryAfter)).toBeGreaterThan(3600);
    const bad = await post("/v1/pass", { pub: "AAAA" }, "client-d");
    expect(bad.status).toBe(400);
  });

  it("publishes the pool's addresses and every guest name it used, and reports the float and the burn", async () => {
    const list = (await (await fetch(`${BASE}/v1/pool`)).json()) as { accounts: string[]; treasury: string; names: { account: string; name: string; joined: number; left: number | null }[] };
    expect(list.accounts).toHaveLength(2);
    expect(list.treasury).toBe(tp.sponsor.treasury.address);
    expect(list.names.length).toBeGreaterThanOrEqual(2);
    expect(list.names.every((n) => list.accounts.includes(n.account) && n.left !== null)).toBe(true);
    const st = (await (await fetch(`${BASE}/v1/status`)).json()) as { floatUgnot: string; burn: { totalUgnot: string }; passes: { total: number } };
    expect(BigInt(st.floatUgnot) + BigInt(st.burn.totalUgnot)).toBe(tp.funded);
    expect(st.passes.total).toBe(2);
    evidence["status"] = st;
  });
});

describe("a staged pass", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  beforeAll(async () => { tp = await testPool({ size: 2, kind: "staged", prepared: 1, floorUgnot: 2n * G }, 5n * G); srv = await serve(tp); });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("is refused until an account is staged, then starts in the Library with the lens and finishes the chart under a 0.5 GNOT cap", async () => {
    expect((await askPass("staged-a")).body["error"]).toBe("pool-empty");
    const t0 = await tp.pool.float(true);
    expect(await tp.pool.prepare()).toBe(1);
    const ready = tp.pool.snapshot().slots.find((s) => s.status === "ready");
    expect(ready).toBeDefined();
    const staged = await tp.chain.player(ready?.address ?? "");
    expect(staged).toMatchObject({ at: "library" });
    expect(staged?.items).toContain("lens");
    const { key, pass, status } = await askPass("staged-a");
    expect(status).toBe(201);
    expect(pass).toMatchObject({ kind: "staged", start: "library", spendLimit: "500000" });
    const { rows } = await play(guestSigner(pass.master, key), STAGED_REST);
    const p = await tp.chain.player(pass.master);
    expect(p?.items).toContain("chart");
    const s = await rpc.session(pass.master, key.address);
    expect(s?.spendUsed).toBeLessThan(500_000n);
    await tp.pool.release(tp.pool.slotOf(pass.master)?.index ?? 0, "test over");
    const closed = tp.pool.snapshot().closed.at(-1);
    evidence["stagedQuest"] = { commands: rows.length, spendUsed: s?.spendUsed, maxGas: maxGas(rows), burnCycle: closed?.burn, floatBefore: t0, rows };
  });

  it("close --drain makes a staged player leave, sends every account's balance to the treasury, and the books still match", async () => {
    expect(await tp.pool.prepare()).toBe(1);
    const done = await tp.pool.close(true);
    for (const a of await tp.sponsor.addresses(2)) {
      expect(await tp.chain.sessions(a)).toEqual([]);
      expect(await tp.chain.player(a)).toBeNull();
      expect(await tp.chain.balance(a)).toBeLessThanOrEqual(10_000n);
    }
    const rep = await tp.pool.report();
    expect(BigInt(rep.floatUgnot) + BigInt(rep.burn.totalUgnot)).toBe(tp.funded);
    evidence["closeDrain"] = { done, float: rep.floatUgnot, burn: rep.burn };
  });
});

describe("a key whose address is already an account", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  // The next lookup of `racing` reports no account, then test1 funds that address: the account appears between the check and the grant.
  let racing = "";
  beforeAll(async () => {
    tp = await testPool({ size: 2, kind: "staged", prepared: 1, floorUgnot: 2n * G }, 5n * G, (c) => ({
      ...c,
      exists: async (a) => {
        if (a !== "" && a === racing) {
          racing = "";
          await fund(a, 1n);
          return false;
        }
        return c.exists(a);
      },
    }));
    srv = await serve(tp);
    expect(await tp.pool.prepare()).toBe(1);
  });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("is refused before anything is reserved or spent (test1's public key)", async () => {
    const float0 = await tp.pool.float(true);
    const before = tp.pool.snapshot();
    const r = await askPass("existing-a", await test1Key());
    expect(r.status).toBe(400);
    expect(r.body["error"]).toBe("bad-key");
    expect(String(r.body["message"])).toMatch(/already an account/u);
    const after = tp.pool.snapshot();
    expect(after.slots.map((x) => x.status)).toEqual(before.slots.map((x) => x.status));
    expect(after.closed).toHaveLength(0);
    expect(await tp.pool.float(true)).toBe(float0);
    evidence["existingKey"] = { status: r.status, body: r.body };
  });

  it("when the address becomes an account mid-lend, the chain refuses the grant, the staged account stays staged, and the client is charged the attempt", async () => {
    const ready = tp.pool.snapshot().slots.find((x) => x.status === "ready");
    expect(ready).toBeDefined();
    const float0 = await tp.pool.float(true);
    const key = newSessionKey();
    racing = key.address;
    const r = await askPass("existing-b", key);
    expect(r.status).toBe(400);
    expect(r.body["error"]).toBe("bad-key");
    expect(await rpc.account(key.address)).not.toBeNull();
    // The chain refused the grant at simulation: the account is still the staged player, with no session, and nothing was spent.
    expect(tp.pool.slotOf(ready?.address ?? "")?.status).toBe("ready");
    expect(await tp.chain.player(ready?.address ?? "")).toMatchObject({ at: "library" });
    expect(await rpc.sessions(ready?.address ?? "")).toHaveLength(0);
    expect(await tp.pool.float(true)).toBe(float0);
    expect(tp.logs.join("\n")).toMatch(/collides with existing account/u);
    // The attempt counted against the client.
    const again = await askPass("existing-b");
    expect(again.status).toBe(429);
    expect(again.body["error"]).toBe("rate-limited");
    // The staged account goes to the next guest as it is, and plays.
    const next = await askPass("existing-c");
    expect(next.status).toBe(201);
    expect(next.pass.master).toBe(ready?.address);
    const { replies } = await play(guestSigner(next.pass.master, next.key), ["look"]);
    expect(replies[0]).toMatch(/Library/iu);
    evidence["existingKeyRace"] = { refusal: tp.logs.find((l) => l.includes("collides")) ?? "", floatBefore: float0 };
    expect((await post("/v1/return", { id: next.pass.id, token: next.token }, "existing-c")).status).toBe(200);
  });
});

describe("one client sending requests at once", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  beforeAll(async () => { tp = await testPool({ size: 3, kind: "full", floorUgnot: 2n * G }, 8n * G); srv = await serve(tp); });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("gets one pass between them", async () => {
    const got = await Promise.all(Array.from({ length: 4 }, async () => askPass("burst")));
    expect(got.map((g) => g.status).sort()).toEqual([201, 429, 429, 429]);
    expect(got.filter((g) => g.body["error"] === "has-pass")).toHaveLength(3);
    const leased = tp.pool.snapshot().slots.filter((x) => x.status === "leased");
    expect(leased).toHaveLength(1);
    for (const x of tp.pool.snapshot().slots) expect(await rpc.sessions(x.address)).toHaveLength(x.status === "leased" ? 1 : 0);
    const one = got.find((g) => g.status === 201);
    expect((await post("/v1/return", { id: one?.pass.id, token: one?.token }, "burst")).status).toBe(200);
    expect((await askPass("burst")).body["error"]).toBe("rate-limited");
    evidence["burst"] = got.map((g) => g.status);
  });
});

describe("what a guest key cannot do", () => {
  let tp: TestPool;
  let key: KeyPair;
  let pass: Pass;
  beforeAll(async () => {
    tp = await testPool({ size: 1, kind: "full", floorUgnot: G }, 3n * G);
    key = newSessionKey();
    pass = (await tp.pool.issue({ pub: key.pub, client: "", source: "minted" })).pass;
    await play(guestSigner(pass.master, key), ["look"]);
  });
  afterAll(async () => { await tp.pool.release(1, "test over"); await tp.close(); });

  it("the world refuses every main-key verb from it (simulated: free)", async () => {
    const ss = guestSigner(pass.master, key);
    const out: Record<string, string> = {};
    for (const [f, args] of [
      ["Do", ["drop lantern"]], ["Do", ["give lantern to ada"]], ["Leave", []], ["Join", ["someoneelse"]], ["Dig", ["commons", "north", "threshold", "south"]],
      ["DeclareResident", ["", "llm", "x", "y"]], ["ClaimTips", ["commons"]], ["TransferRoom", ["commons", key.address]], ["SetOpen", ["commons", "true"]],
    ] as const) {
      out[`${f} ${args.join(" ")}`] = await refusal(ss.simulate(f, args));
    }
    for (const [k, v] of Object.entries(out)) {
      if (k.startsWith("Do drop") || k.startsWith("Do give")) expect(v, k).toMatch(/session key cannot|main key|You don't have|not holding|have no/iu);
      else expect(v, k).toMatch(/session key cannot do this|sign with your main key/iu);
    }
    const tip = await refusal(rpc.simulate(await handSigned(key, await acct(), [callWith(pass.master, "Tip", ["commons"], "", "1000ugnot")], 20_000n, 20_000_000n)));
    expect(tip).toMatch(/session key cannot|takes no coins|not allowed|unauthorized|signature/iu);
    out["Tip with coins"] = tip;
    evidence["refusedByWorld"] = out;
  });

  async function acct(): Promise<{ accountNumber: string; sequence: string }> {
    const s = await rpc.session(pass.master, key.address);
    if (!s) throw new Error("no session");
    return { accountNumber: s.accountNumber, sequence: s.sequence };
  }

  it("the chain refuses a bank send, a new session, a revoke and another realm, before execution and at no cost", async () => {
    const stranger = newSessionKey().address;
    const out: Record<string, string> = {};
    const tries: [string, Parameters<typeof handSigned>[2]][] = [
      ["bank send to a stranger", [sendMsg(pass.master, stranger, 100_000n)]],
      ["bank send to the guest key", [sendMsg(pass.master, key.address, 100_000n)]],
      ["create a session", [grantMessage({ master: pass.master, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 9n * G, spendPeriodSec: 0, expiresAt: (await rpc.status()).time + 999 })]],
      ["revoke every session", [revokeAllMsg(pass.master)]],
      ["call the stewards", [{ type: "/vm.m_call", value: { caller: pass.master, send: "", max_deposit: "", pkg_path: "gno.land/r/nym-warren001/stewards/v1", func: "Propose", args: ["list", "x", "y"] } }]],
    ];
    for (const [label, msgs] of tries) {
      const b0 = await tp.chain.balance(pass.master);
      out[label] = await refusal(rpc.broadcastCommit(await handSigned(key, await acct(), msgs, 20_000n, 20_000_000n)));
      expect(out[label], label).not.toBe("");
      expect(await tp.chain.balance(pass.master), label).toBe(b0);
    }
    expect(await tp.chain.balance(stranger)).toBe(0n);
    expect(await rpc.account(key.address)).toBeNull();
    expect(await rpc.sessions(pass.master)).toHaveLength(1);
    evidence["refusedByChain"] = out;
  });

  it("a main-key verb the holder broadcasts by hand (skipping simulation) lands, fails in the world, and pays its fee out of the cap", async () => {
    const s0 = await rpc.session(pass.master, key.address);
    const b0 = await tp.chain.balance(pass.master);
    const e = await rpc.broadcastCommit(await handSigned(key, await acct(), [callWith(pass.master, "Leave", [], "")], 20_000n, 20_000_000n)).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(WarrenTxError);
    expect((e as WarrenTxError).hash).not.toBeNull();
    expect(`${(e as WarrenTxError).message} ${(e as WarrenTxError).detail} ${(e as WarrenTxError).worldText ?? ""}`).toMatch(/session key cannot do this|main key/iu);
    const s1 = await rpc.session(pass.master, key.address);
    const paid = b0 - (await tp.chain.balance(pass.master));
    expect(paid).toBe(20_000n);
    expect((s1?.spendUsed ?? 0n) - (s0?.spendUsed ?? 0n)).toBe(paid);
    expect(await tp.chain.player(pass.master)).not.toBeNull();
    evidence["refusedByWorldBroadcast"] = { hash: (e as WarrenTxError).hash, fee: paid, spendUsedBefore: s0?.spendUsed, spendUsedAfter: s1?.spendUsed };
  });
});

describe("the cap", () => {
  let tp: TestPool;
  beforeAll(async () => { tp = await testPool({ size: 1, kind: "full", capUgnot: 60_000n, floorUgnot: G }, 3n * G); });
  afterAll(async () => { await tp.close(); });

  it("stops the key at the cap; a hand-signed command past it is refused at no cost; the sweeper then frees the account", async () => {
    const key = newSessionKey();
    const { pass } = await tp.pool.issue({ pub: key.pub, client: "", source: "minted" });
    const ss = guestSigner(pass.master, key);
    let looks = 0;
    let stop = "";
    while (stop === "" && looks < 20) {
      stop = await refusal(play(ss, ["look"]));
      if (stop === "") looks++;
    }
    expect(stop).toMatch(/spend-limit/u);
    const s = await rpc.session(pass.master, key.address);
    expect(s?.spendUsed).toBeLessThanOrEqual(60_000n);
    const b0 = await tp.chain.balance(pass.master);
    const direct = await refusal(rpc.broadcastCommit(await handSigned(key, { accountNumber: s?.accountNumber ?? "", sequence: s?.sequence ?? "" }, [callMessage(pass.master, WORLD, "Do", ["look"])], 50_000n, 50_000_000n)));
    expect(direct).toMatch(/spend|allowance|exceed/iu);
    expect(await tp.chain.balance(pass.master)).toBe(b0);
    const swept = await tp.pool.sweep();
    expect(swept.join("\n")).toContain("spent");
    expect(await rpc.sessions(pass.master)).toHaveLength(0);
    evidence["cap"] = { cap: 60_000, looks, spendUsed: s?.spendUsed, refusal: stop, direct };
  });
});

describe("expiry, the 16-session limit and recycling", () => {
  let tp: TestPool;
  beforeAll(async () => { tp = await testPool({ size: 1, kind: "full", ttlSec: 15, floorUgnot: G }, 4n * G); });
  afterAll(async () => { await tp.close(); });

  it("an expired pass refuses its key at no cost, and the sweeper releases it", async () => {
    const key = newSessionKey();
    const { pass } = await tp.pool.issue({ pub: key.pub, client: "", source: "minted" });
    await play(guestSigner(pass.master, key), ["look"]);
    const s = await rpc.session(pass.master, key.address);
    await chainPast(pass.expiresAt);
    expect(await refusal(guestSigner(pass.master, key).simulate("Do", ["look"]))).toMatch(/session-expired|expired/u);
    const b0 = await tp.chain.balance(pass.master);
    const direct = await refusal(rpc.broadcastCommit(await handSigned(key, { accountNumber: s?.accountNumber ?? "", sequence: s?.sequence ?? "" }, [callMessage(pass.master, WORLD, "Do", ["look"])], 20_000n, 20_000_000n)));
    expect(direct).not.toBe("");
    expect(await tp.chain.balance(pass.master)).toBe(b0);
    expect(await rpc.sessions(pass.master)).toHaveLength(1);
    expect((await tp.pool.sweep()).join("\n")).toContain("expired");
    expect(await rpc.sessions(pass.master)).toHaveLength(0);
    expect(await tp.chain.player(pass.master)).toBeNull();
    evidence["expiry"] = { direct };
  });

  it("sixteen stray sessions fill the account; expired, they still count until the sweeper revokes them all", async () => {
    const sponsorKey = await tp.sponsor.account(1);
    const exp = (await rpc.status()).time + 10;
    const grants = Array.from({ length: 16 }, () => grantMessage({ master: sponsorKey.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 1000n, spendPeriodSec: 0, expiresAt: exp }));
    await tp.chain.send(sponsorKey, grants, "test: fill");
    expect(await rpc.sessions(sponsorKey.address)).toHaveLength(16);
    const seventeenth = await refusal(tp.chain.send(sponsorKey, [grantMessage({ master: sponsorKey.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 1000n, spendPeriodSec: 0, expiresAt: exp })], "test"));
    expect(seventeenth).toMatch(/too many sessions/u);
    await chainPast(exp);
    expect(await rpc.sessions(sponsorKey.address)).toHaveLength(16);
    expect((await tp.pool.sweep()).join("\n")).toContain("cleaned");
    expect(await rpc.sessions(sponsorKey.address)).toHaveLength(0);
    evidence["sixteen"] = { seventeenth };
  });

  it("recycles the one account: the next guest is a new player, the old guest's key and a stray session are dead", async () => {
    const a = newSessionKey();
    const pa = (await tp.pool.issue({ pub: a.pub, client: "", source: "minted" })).pass;
    await play(guestSigner(pa.master, a), ["look", "'I am the first guest."]);
    const aAcct = await rpc.session(pa.master, a.address);
    await tp.pool.release(1, "returned");
    // A session the pool does not know about, granted out of band on the idle account.
    const sponsorKey = await tp.sponsor.account(1);
    const stray = newSessionKey();
    await tp.chain.send(sponsorKey, [grantMessage({ master: sponsorKey.address, sessionPub: stray.pub, worldPath: WORLD, spendLimitUgnot: G, spendPeriodSec: 0, expiresAt: (await rpc.status()).time + 3600 })], "test: stray");
    const b = newSessionKey();
    const pb = (await tp.pool.issue({ pub: b.pub, client: "", source: "minted" })).pass;
    expect(pb.master).toBe(pa.master);
    expect(pb.name).not.toBe(pa.name);
    const fresh = await tp.chain.player(pb.master);
    expect(fresh).toMatchObject({ name: pb.name, commands: 0, solves: 0, items: [] });
    expect((await rpc.sessions(pb.master)).map((x) => x.address)).toEqual([b.address]);
    expect(await refusal(guestSigner(pa.master, a).simulate("Do", ["'I am a previous guest's key."]))).toMatch(/session-missing/u);
    expect(await refusal(guestSigner(pa.master, stray).simulate("Do", ["look"]))).toMatch(/session-missing/u);
    const b0 = await tp.chain.balance(pb.master);
    const stale = await refusal(rpc.broadcastCommit(await handSigned(a, { accountNumber: aAcct?.accountNumber ?? "", sequence: aAcct?.sequence ?? "" }, [callMessage(pa.master, WORLD, "Do", ["'I am a previous guest's key."])], 20_000n, 20_000_000n)));
    expect(stale).not.toBe("");
    expect(await tp.chain.balance(pb.master)).toBe(b0);
    const { replies } = await play(guestSigner(pb.master, b), ["look"]);
    expect(replies[0]).not.toContain("previous guest");
    await tp.pool.release(1, "test over");
    evidence["recycle"] = { first: pa.name, second: pb.name, staleBroadcast: stale };
  });
});

describe("revoking one session at a time (GUESTPASS_REVOKE=each)", () => {
  let tp: TestPool;
  beforeAll(async () => { tp = await testPool({ size: 1, kind: "full", floorUgnot: G, revokeEach: true }, 4n * G); });
  afterAll(async () => { await tp.close(); });

  it("clears sixteen sessions in the lend's own transaction, then the guest's in the release", async () => {
    const sponsorKey = await tp.sponsor.account(1);
    await fund(sponsorKey.address, 100_000n);
    const exp = (await rpc.status()).time + 3600;
    const grants = Array.from({ length: 16 }, () => grantMessage({ master: sponsorKey.address, sessionPub: newSessionKey().pub, worldPath: WORLD, spendLimitUgnot: 1000n, spendPeriodSec: 0, expiresAt: exp }));
    await tp.chain.send(sponsorKey, grants, "test: fill");
    expect(await rpc.sessions(sponsorKey.address)).toHaveLength(16);
    const key = newSessionKey();
    const { pass } = await tp.pool.issue({ pub: key.pub, client: "", source: "minted" });
    expect((await rpc.sessions(pass.master)).map((x) => x.address)).toEqual([key.address]);
    const lend = await memoOf(tp.pool.snapshot().slots[0]?.lease?.grantTx ?? "");
    expect(lend).toBe(`${GUEST_MEMO}: lend`);
    await play(guestSigner(pass.master, key), ["look"]);
    await tp.pool.release(1, "test over");
    expect(await rpc.sessions(pass.master)).toHaveLength(0);
    expect(await tp.chain.player(pass.master)).toBeNull();
  });
});

describe("the watcher", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  const stop = new AbortController();
  let watching: Promise<void>;
  beforeAll(async () => {
    // The dispenser here refuses to lend while the watcher is more than 20 blocks behind, as `serve` does.
    tp = await testPool({ size: 2, kind: "full", capUgnot: 1_500_000n, floorUgnot: G, maxWatchLag: 20 }, 6n * G);
    srv = await serve(tp);
    watching = watch(tp.pool, { rpc: RPC, indexer: "", intervalMs: 500, signal: stop.signal }, (l) => { tp.logs.push(l); });
  });
  afterAll(async () => { stop.abort(); await watching; await srv.close(); await tp.close(); });

  async function ended(master: string): Promise<boolean> {
    for (let i = 0; i < 40; i++) {
      if (tp.pool.slotOf(master)?.status === "idle") return true;
      await sleep(500);
    }
    return false;
  }

  it("leaves a pass alone that plays the Star Chart: no false alarm from the world's own deposits", async () => {
    const { key, pass } = await askPass("honest");
    await play(guestSigner(pass.master, key), FULL);
    const height = (await rpc.status()).height;
    for (let i = 0; i < 40 && tp.pool.watchFrom <= height; i++) await sleep(500);
    expect(tp.pool.watchFrom).toBeGreaterThan(height);
    expect(tp.pool.slotOf(pass.master)?.status).toBe("leased");
    expect(tp.logs.filter((l) => l.startsWith("watch:"))).toEqual([]);
    await tp.pool.release(tp.pool.slotOf(pass.master)?.index ?? 0, "test over");
  });

  it("ends a pass that flags a room, and bans its client", async () => {
    const { key, pass } = await askPass("flagger");
    const ss = guestSigner(pass.master, key);
    await ss.send("Flag", ["observatory", "a guest pass test"], await ss.simulate("Flag", ["observatory", "a guest pass test"]));
    expect(await ended(pass.master)).toBe(true);
    expect(await rpc.sessions(pass.master)).toHaveLength(0);
    expect(tp.pool.snapshot().closed.at(-1)?.reason).toMatch(/^flagged observatory/u);
    const again = await askPass("flagger");
    expect(again.status).toBe(403);
    expect(again.body["error"]).toBe("banned");
    evidence["flag"] = { reason: tp.pool.snapshot().closed.at(-1)?.reason };
  });

  it("the client's 0.5 GNOT max_deposit refuses the hog's hoard at simulation; a hand-signed hoard lands, the watcher ends the pass, and the loss stays under the cap", async () => {
    const { key, pass } = await askPass("hoarder");
    const ss = guestSigner(pass.master, key);
    await play(ss, ["s", "s", "w"]);
    expect((await tp.chain.player(pass.master))?.at).toBe("hog");
    const sim = await refusal(ss.simulate("Do", ["hoard"]));
    expect(sim).not.toBe("");
    const s = await rpc.session(pass.master, key.address);
    const b0 = await tp.chain.balance(pass.master);
    const out = await rpc.broadcastCommit(await handSigned(key, { accountNumber: s?.accountNumber ?? "", sequence: s?.sequence ?? "" }, [callWith(pass.master, "Do", ["hoard"], "2000000ugnot")], 60_000n, 60_000_000n));
    const hogDeposit = out.events.filter((e) => e.kind === "deposit" && e.pkgPath !== WORLD).reduce((x, e) => x + (e.kind === "deposit" ? e.ugnot : 0n), 0n);
    expect(hogDeposit).toBeGreaterThan(500_000n);
    expect(await ended(pass.master)).toBe(true);
    const closed = tp.pool.snapshot().closed.at(-1);
    expect(closed?.reason).toMatch(/^paid \d+ ugnot of storage to gno\.land\/r\/nym-warren001\/e2e\/hog\/v1/u);
    expect(BigInt(closed?.spendUsed ?? "0")).toBeLessThanOrEqual(1_500_000n);
    expect((await askPass("hoarder")).body["error"]).toBe("banned");
    evidence["hog"] = { simulateRefusal: sim, hogDeposit, fee: out.feeUgnot, balanceBefore: b0, spendUsed: closed?.spendUsed, burn: closed?.burn };
  });
});

describe("a flag the watcher reads late", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  beforeAll(async () => { tp = await testPool({ size: 1, kind: "full", floorUgnot: G }, 4n * G); srv = await serve(tp); });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("bans the guest who flagged and returned the pass at once, not the next guest on the same account", async () => {
    const a = await askPass("late-a");
    expect(a.status).toBe(201);
    const ss = guestSigner(a.pass.master, a.key);
    await ss.send("Flag", ["tinker", "a guest pass test"], await ss.simulate("Flag", ["tinker", "a guest pass test"]));
    expect((await post("/v1/return", { id: a.pass.id, token: a.token }, "late-a")).status).toBe(200);
    const b = await askPass("late-b");
    expect(b.status).toBe(201);
    expect(b.pass.master).toBe(a.pass.master);
    // Only now does the watcher start, from the pool's first height: it reads A's flag while B holds the account.
    const stop = new AbortController();
    const watching = watch(tp.pool, { rpc: RPC, indexer: "", intervalMs: 300, signal: stop.signal }, (l) => { tp.logs.push(l); });
    const head = (await rpc.status()).height;
    for (let i = 0; i < 60 && tp.pool.watchFrom <= head; i++) await sleep(300);
    stop.abort();
    await watching;
    expect(tp.pool.watchFrom).toBeGreaterThan(head);
    expect(tp.logs.join("\n")).toMatch(/flagged tinker/u);
    expect(tp.pool.slotOf(b.pass.master)?.status).toBe("leased");
    expect(await rpc.sessions(b.pass.master)).toHaveLength(1);
    const againA = await askPass("late-a");
    expect(againA.status).toBe(403);
    expect(againA.body["error"]).toBe("banned");
    const againB = await askPass("late-b");
    expect(againB.body["error"]).toBe("has-pass");
    expect((await post("/v1/return", { id: b.pass.id, token: b.token }, "late-b")).status).toBe(200);
    evidence["lateFlag"] = { a: a.pass.name, b: b.pass.name, banned: againA.body };
  });
});

describe("ten passes at once", () => {
  let tp: TestPool;
  let srv: { close(): Promise<void> };
  beforeAll(async () => { tp = await testPool({ size: 10, kind: "full", floorUgnot: 2n * G, dailyBurnUgnot: 30n * G }, 25n * G); srv = await serve(tp); });
  afterAll(async () => { await srv.close(); await tp.close(); });

  it("ten clients each get a different account and all finish the Star Chart; the books match the chain", async () => {
    const float0 = await tp.pool.float(true);
    const got = await Promise.all(Array.from({ length: 10 }, (_, i) => askPass(`crowd-${String(i)}`)));
    expect(got.map((g) => g.status)).toEqual(Array<number>(10).fill(201));
    expect(new Set(got.map((g) => g.pass.master)).size).toBe(10);
    expect((await askPass("crowd-late")).body["error"]).toBe("pool-empty");
    const t0 = Date.now();
    const runs = await Promise.all(got.map((g) => play(guestSigner(g.pass.master, g.key), FULL)));
    const seconds = (Date.now() - t0) / 1000;
    const report = await tp.pool.report();
    for (const g of got) expect((await tp.chain.player(g.pass.master))?.items).toContain("chart");
    for (const g of got) expect((await post("/v1/return", { id: g.pass.id, token: g.token }, "x")).status).toBe(200);
    const float1 = await tp.pool.float(true);
    const after = await tp.pool.report();
    expect(after.passes.live).toBe(0);
    expect(float0 - float1).toBe(BigInt(after.burn.totalUgnot));
    evidence["ten"] = {
      commands: runs.reduce((x, r) => x + r.rows.length, 0), seconds, float0, peakDrawn: report.drawnUgnot, burn: after.burn,
      maxGas: Math.max(...runs.map((r) => maxGas(r.rows))), spend: runs.map((r) => sum(r.rows, "fee") + sum(r.rows, "deposit")),
    };
  });
});

describe("the floor", () => {
  let tp: TestPool;
  beforeAll(async () => { tp = await testPool({ size: 1, kind: "full", floorUgnot: 50n * G }, 2n * G); });
  afterAll(async () => { await tp.close(); });

  it("issues nothing below the floor, and serve refuses to start", async () => {
    const e = await tp.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PoolError);
    expect((e as PoolError).code).toBe("below-floor");
    await tp.store.unlock();
    const env = {
      ...process.env, GUESTPASS_NETWORK: "local", GUESTPASS_RPC: RPC, GUESTPASS_SPONSOR_FILE: join(tp.dir, "sponsor.mnemonic"),
      GUESTPASS_STATE: join(tp.dir, "state.json"), GUESTPASS_ACCOUNTS: "1", GUESTPASS_KIND: "full", GUESTPASS_FLOOR_UGNOT: String(50n * G), GUESTPASS_PORT: String(PORT),
    };
    const r = spawnSync(process.execPath, [CLI, "serve"], { env, encoding: "utf8", timeout: 60_000 });
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/below its floor/u);
    await tick();
  });
});
