import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantMessage, newMnemonic, newSessionKey } from "@warren/session-signer";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultConfig, Pool, PoolError, type PoolConfig } from "../src/pool.ts";
import { sponsorFromWords, type Sponsor } from "../src/sponsor.ts";
import { fileStore, type Store } from "../src/store.ts";
import { FakeChain } from "./fake.ts";

const G = 1_000_000n;

interface Rig {
  chain: FakeChain;
  sponsor: Sponsor;
  store: Store;
  pool: Pool;
  now: { ms: number };
  dir: string;
}

async function rig(over: Partial<PoolConfig> = {}, fund = 20n * G, words = newMnemonic()): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), "guestpass-unit-"));
  const chain = new FakeChain();
  const sponsor = await sponsorFromWords(words);
  chain.balances.set(sponsor.treasury.address, fund);
  const store = fileStore(join(dir, "state.json"));
  const now = { ms: Date.UTC(2026, 11, 14, 12) };
  const pool = await Pool.open(chain, sponsor, store, { ...defaultConfig("full"), size: 2, floorUgnot: G, ...over }, () => undefined, () => now.ms);
  return { chain, sponsor, store, pool, now, dir };
}

const err = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof PoolError ? e.code : e instanceof Error ? e.message : String(e);
  }
};

describe("Pool", () => {
  let r: Rig;
  beforeEach(async () => { r = await rig(); });

  it("lends a full pass in one transaction: Join under a guest name and a world-only, capped, expiring grant", async () => {
    const k = newSessionKey();
    const t0 = r.chain.time;
    const { pass, returnToken } = await r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" });
    expect(pass).toMatchObject({ kind: "full", start: "commons", spendLimit: "1200000", session: k.address, memo: "warren guest pass (team-funded)" });
    expect(returnToken).not.toBe("");
    const lend = r.chain.sent.at(-1);
    expect(lend?.types).toEqual(["/vm.m_call:Join", "/auth.m_create_session"]);
    expect(lend?.memo).toBe("warren guest pass (team-funded): lend");
    const s = await r.chain.sessions(pass.master);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ address: k.address, allowPaths: ["vm/exec:gno.land/r/nym-warren001/world/v1"], spendLimit: 1_200_000n, expiresAt: pass.expiresAt });
    // Two hours of chain time from the block before the lend (a top-up may come first).
    expect(pass.expiresAt - t0).toBeGreaterThanOrEqual(7200);
    expect(pass.expiresAt - t0).toBeLessThanOrEqual(7200 + 10);
    // The state names the key's address and a hash of the token, never the token.
    const raw = await readFile(r.store.path, "utf8");
    expect(raw).toContain(k.address);
    expect(raw).not.toContain(returnToken);
  });

  it("revokes every session an account holds in the same transaction that lends it, so no earlier key survives", async () => {
    const acct = await r.sponsor.account(1);
    const stray = newSessionKey();
    r.chain.balances.set(acct.address, 2n * G);
    await r.chain.send(acct, [grantMessage({ master: acct.address, sessionPub: stray.pub, worldPath: r.chain.world, spendLimitUgnot: G, spendPeriodSec: 0, expiresAt: r.chain.time + 99 })], "out of band");
    const k = newSessionKey();
    const { pass } = await r.pool.issue({ pub: k.pub, client: "", source: "minted" });
    expect(pass.master).toBe(acct.address);
    expect(r.chain.sent.at(-1)?.types).toEqual(["/auth.m_revoke_all_sessions", "/vm.m_call:Join", "/auth.m_create_session"]);
    expect((await r.chain.sessions(acct.address)).map((s) => s.address)).toEqual([k.address]);
  });

  it("with GUESTPASS_REVOKE=each, revokes every listed session one by one, in the lend and in the release", async () => {
    const e = await rig({ revokeEach: true });
    const acct = await e.sponsor.account(1);
    e.chain.balances.set(acct.address, 2n * G);
    const strays = [newSessionKey(), newSessionKey()];
    for (const st of strays) await e.chain.send(acct, [grantMessage({ master: acct.address, sessionPub: st.pub, worldPath: e.chain.world, spendLimitUgnot: G, spendPeriodSec: 0, expiresAt: e.chain.time + 99 })], "out of band");
    const k = newSessionKey();
    const { pass } = await e.pool.issue({ pub: k.pub, client: "", source: "minted" });
    expect(e.chain.sent.at(-1)?.types).toEqual(["/auth.m_revoke_session", "/auth.m_revoke_session", "/vm.m_call:Join", "/auth.m_create_session"]);
    expect((await e.chain.sessions(acct.address)).map((s) => s.address)).toEqual([k.address]);
    await e.pool.release(e.pool.slotOf(pass.master)?.index ?? 0, "test");
    expect(e.chain.sent.at(-1)?.types).toEqual(["/auth.m_revoke_session", "/vm.m_call:Leave"]);
    expect(await e.chain.sessions(acct.address)).toEqual([]);
  });

  it("never grants one key twice, even after the pass ended", async () => {
    const k = newSessionKey();
    const { pass } = await r.pool.issue({ pub: k.pub, client: "", source: "minted" });
    await r.pool.release(r.pool.slotOf(pass.master)?.index ?? 0, "test");
    expect(await err(r.pool.issue({ pub: k.pub, client: "", source: "minted" }))).toBe("key-used");
    expect(await err(r.pool.issue({ pub: new Uint8Array(33), client: "", source: "minted" }))).toBe("bad-key");
  });

  it("releases with one transaction that revokes every session and leaves; the books balance", async () => {
    const funded = await r.pool.float(true);
    const k = newSessionKey();
    const { pass } = await r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" });
    r.chain.spend(pass.master, k.address, 300_000n);
    const closed = await r.pool.release(r.pool.slotOf(pass.master)?.index ?? 0, "returned");
    expect(r.chain.sent.at(-1)?.types).toEqual(["/auth.m_revoke_all_sessions", "/vm.m_call:Leave"]);
    expect(await r.chain.sessions(pass.master)).toHaveLength(0);
    expect(await r.chain.player(pass.master)).toBeNull();
    expect(closed).toMatchObject({ reason: "returned", spendUsed: "300000" });
    // Lend and end fees (2 × 2,000), the guest's 300,000, and Join's 20,000 that Leave did not refund.
    expect(closed?.burn).toBe("324000");
    const rep = await r.pool.report();
    expect(BigInt(rep.floatUgnot) + BigInt(rep.burn.totalUgnot)).toBe(funded);
    expect(rep.burn.transferFeesUgnot).toBe("2000");
    expect(r.pool.publicList().names).toEqual([{ account: pass.master, name: pass.name, joined: closed?.grantHeight, left: closed?.endHeight }]);
  });

  it("refuses below the floor, past the daily caps, and when every account is lent", async () => {
    const low = await rig({ floorUgnot: 50n * G });
    expect(await err(low.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("below-floor");
    const one = await rig({ dailyPasses: 1 });
    await one.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    expect(await err(one.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("daily-limit");
    one.now.ms += 86_400_000;
    await one.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    const full = await rig({ size: 1 });
    await full.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    expect(await err(full.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("pool-empty");
    const budget = await rig({ dailyBurnUgnot: 2n * G });
    await budget.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    expect(await err(budget.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("daily-limit");
  });

  it("limits a client to one live pass and one pass per period, and bans one whose pass flagged a room", async () => {
    const a = await r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("has-pass");
    await r.pool.giveBack(a.pass.id, a.returnToken);
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("rate-limited");
    r.now.ms += 6 * 3600 * 1000 + 1;
    const b = await r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    await r.pool.endForAbuse(b.pass.master, "flagged library (tx x)");
    r.now.ms += 6 * 3600 * 1000 + 1;
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("banned");
    expect(await err(r.pool.giveBack(a.pass.id, a.returnToken))).toBe("not-found");
  });

  it("checks the return token", async () => {
    const a = await r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect(await err(r.pool.giveBack(a.pass.id, "wrong"))).toBe("bad-token");
    expect(await r.chain.sessions(a.pass.master)).toHaveLength(1);
  });

  it("marks an account dirty when the lending transaction fails, and the sweeper cleans it up", async () => {
    r.chain.balances.set((await r.sponsor.account(1)).address, 2n * G);
    r.chain.failNext = "boom";
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("chain");
    const slot = r.pool.snapshot().slots.find((s) => s.status === "dirty");
    expect(slot?.note).toContain("boom");
    // Nothing landed: the account holds no player and no session, and the sweeper frees it.
    await r.pool.sweep();
    expect(r.pool.snapshot().slots.every((s) => s.status === "idle")).toBe(true);
  });

  it("treats a step a crash interrupted as dirty on the next start", async () => {
    const k = newSessionKey();
    const { pass } = await r.pool.issue({ pub: k.pub, client: "", source: "minted" });
    const s = JSON.parse(await readFile(r.store.path, "utf8")) as { slots: { address: string; status: string }[] };
    for (const x of s.slots) if (x.address === pass.master) x.status = "leasing";
    await writeFile(r.store.path, JSON.stringify(s));
    const again = await Pool.open(r.chain, r.sponsor, r.store, { ...defaultConfig("full"), size: 2, floorUgnot: G }, () => undefined, () => r.now.ms);
    expect(again.slotOf(pass.master)?.status).toBe("dirty");
    await again.sweep();
    expect(again.slotOf(pass.master)?.status).toBe("idle");
    expect(await r.chain.sessions(pass.master)).toHaveLength(0);
  });

  it("refuses a state file made with another sponsor", async () => {
    await expect(Pool.open(r.chain, await sponsorFromWords(newMnemonic()), r.store, { ...defaultConfig("full"), size: 2 })).rejects.toThrow(/another sponsor/u);
  });

  it("the sweeper ends expired and spent passes, and revokes sessions an idle account should not have", async () => {
    const k1 = newSessionKey();
    const k2 = newSessionKey();
    const p1 = (await r.pool.issue({ pub: k1.pub, client: "", source: "minted" })).pass;
    const p2 = (await r.pool.issue({ pub: k2.pub, client: "", source: "minted" })).pass;
    r.chain.spend(p2.master, k2.address, 1_190_000n);
    r.chain.time = p1.expiresAt;
    const done = await r.pool.sweep();
    expect(done.join("\n")).toMatch(/expired/u);
    expect(done.join("\n")).toMatch(/spent/u);
    const acct = await r.sponsor.account(1);
    await r.chain.send(acct, [grantMessage({ master: acct.address, sessionPub: newSessionKey().pub, worldPath: r.chain.world, spendLimitUgnot: 1000n, spendPeriodSec: 0, expiresAt: r.chain.time + 1 })], "stray");
    expect((await r.pool.sweep()).join("\n")).toContain("cleaned");
    expect(await r.chain.sessions(acct.address)).toHaveLength(0);
  });

  it("stages accounts ahead for staged passes and lends them with only a grant", async () => {
    const s = await rig({ kind: "staged", capUgnot: 400_000n, reserveUgnot: G, prepared: 1 });
    expect(await err(s.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("pool-empty");
    expect(await s.pool.prepare()).toBe(1);
    expect(s.chain.sent.filter((x) => x.types[0] === "/vm.m_call:Do")).toHaveLength(9);
    const { pass } = await s.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect(pass).toMatchObject({ kind: "staged", start: "library", spendLimit: "400000" });
    expect(s.chain.sent.at(-1)?.types).toEqual(["/auth.m_create_session"]);
    // The minting tool stages one on demand.
    const m = await s.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted", prepareNow: true });
    expect(m.pass.start).toBe("library");
  });

  it("close --drain sends every account's balance back to the treasury", async () => {
    await r.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    await r.pool.close(true);
    for (const a of await r.sponsor.addresses(2)) expect(await r.chain.balance(a)).toBeLessThanOrEqual(10_000n);
    const rep = await r.pool.report();
    expect(rep.passes.live).toBe(0);
    expect(BigInt(rep.treasury.ugnot)).toBeGreaterThan(BigInt(rep.floatUgnot) - 20_000n);
  });

  it("a second process cannot open the same pool", async () => {
    await r.store.lock();
    const other = fileStore(r.store.path);
    // The same process holds it here, and it is alive, so the lock stands.
    await expect(other.lock()).rejects.toThrow(/another process/u);
    await r.store.unlock();
    await other.lock();
    await other.unlock();
  });

  it("publishes the treasury and every account, and says what the list is for", async () => {
    const list = r.pool.publicList();
    expect(list.treasury).toBe(r.sponsor.treasury.address);
    expect(list.accounts).toEqual(await r.sponsor.addresses(2));
    expect(list.about).toMatch(/team-funded/u);
    expect(JSON.stringify(list)).not.toMatch(/salt|client/u);
  });
});
