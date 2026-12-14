import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { grantMessage, newMnemonic, newSessionKey } from "@warren/session-signer";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultConfig, Pool, PoolError, STAGING_FAILURE_LIMIT, type PoolConfig } from "../src/pool.ts";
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
  const pool = await Pool.open(chain, sponsor, store, { ...defaultConfig("full"), size: 2, floorUgnot: G, maxWatchLag: 0, ...over }, () => undefined, () => now.ms);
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
    expect(pass).toMatchObject({ kind: "full", start: "commons", spendLimit: "1500000", session: k.address, memo: "warren guest pass (team-funded)" });
    expect(returnToken).not.toBe("");
    const lend = r.chain.sent.at(-1);
    expect(lend?.types).toEqual(["/vm.m_call:Join", "/auth.m_create_session"]);
    expect(lend?.memo).toBe("warren guest pass (team-funded): lend");
    const s = await r.chain.sessions(pass.master);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ address: k.address, allowPaths: ["vm/exec:gno.land/r/nym-warren001/world/v1"], spendLimit: 1_500_000n, expiresAt: pass.expiresAt });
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
    const budget = await rig({ dailyBurnUgnot: 2n * G + 500_000n });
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
    r.chain.height += 1;
    await r.pool.endForAbuse(b.pass.master, "flagged library (tx x)", r.chain.height);
    r.now.ms += 6 * 3600 * 1000 + 1;
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("banned");
    expect(await err(r.pool.giveBack(a.pass.id, a.returnToken))).toBe("not-found");
  });

  it("checks the return token", async () => {
    const a = await r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect(await err(r.pool.giveBack(a.pass.id, "wrong"))).toBe("bad-token");
    expect(await r.chain.sessions(a.pass.master)).toHaveLength(1);
  });

  it("a lend the chain refuses for its own reasons frees the account at once and is not charged to the client", async () => {
    const funded = await r.pool.float(true);
    r.chain.balances.set((await r.sponsor.account(1)).address, 2n * G);
    r.chain.balances.set(r.sponsor.treasury.address, funded - 2n * G);
    const k = newSessionKey();
    r.chain.failNext = "boom";
    expect(await err(r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" }))).toBe("chain");
    // Nothing landed: no sweep is needed, the account is idle again and the books still balance.
    expect(r.pool.snapshot().slots.map((s) => s.status)).toEqual(["idle", "idle"]);
    expect(r.pool.snapshot().closed.at(-1)?.reason).toContain("boom");
    expect(r.pool.snapshot().days["2026-12-14"]?.passes).toBe(0);
    const rep = await r.pool.report();
    expect(BigInt(rep.floatUgnot) + BigInt(rep.burn.totalUgnot)).toBe(funded);
    // The client may ask again at once, even with the same key: it was never granted.
    const { pass } = await r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" });
    expect(pass.session).toBe(k.address);
  });

  it("marks an account dirty when a lend may have landed, and the sweeper cleans it up", async () => {
    r.chain.balances.set((await r.sponsor.account(1)).address, 2n * G);
    const sessions = r.chain.sessions.bind(r.chain);
    let reads = 0;
    // The grant lands, but the read after it does not show exactly the new session.
    r.chain.sessions = async (m: string) => (++reads === 2 ? [] : sessions(m));
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" }))).toBe("chain");
    r.chain.sessions = sessions;
    const slot = r.pool.snapshot().slots.find((s) => s.status === "dirty");
    expect(slot?.note).toMatch(/lease failed/u);
    await r.pool.sweep();
    expect(r.pool.snapshot().slots.every((s) => s.status === "idle")).toBe(true);
    expect(await r.chain.sessions(slot?.address ?? "")).toHaveLength(0);
  });

  it("refuses a key whose address is already an account, before it reserves or spends anything", async () => {
    const k = newSessionKey();
    r.chain.balances.set(k.address, 1n);
    const sent = r.chain.sent.length;
    expect(await err(r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" }))).toBe("bad-key");
    expect(r.chain.sent.length).toBe(sent);
    expect(r.pool.snapshot().slots.map((s) => s.status)).toEqual(["idle", "idle"]);
    expect(r.pool.snapshot().clients["c1"]).toBeUndefined();
  });

  it("when the key's address becomes an account between the check and the grant, a staged account goes back to waiting and the client is charged", async () => {
    const s = await rig({ kind: "staged", capUgnot: 500_000n, reserveUgnot: 1_200_000n, prepared: 1 });
    expect(await s.pool.prepare()).toBe(1);
    const float0 = await s.pool.float(true);
    const staged = s.pool.snapshot().slots.find((x) => x.status === "ready");
    const k = newSessionKey();
    // The check sees no account; the account appears before the grant (someone sends the key's address 1 ugnot).
    const exists = s.chain.exists.bind(s.chain);
    let first = true;
    s.chain.exists = async (a: string) => {
      if (a === k.address && first) {
        first = false;
        s.chain.balances.set(k.address, 1n);
        return false;
      }
      return exists(a);
    };
    expect(await err(s.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" }))).toBe("bad-key");
    expect(s.pool.slotOf(staged?.address ?? "")?.status).toBe("ready");
    expect(await s.chain.player(staged?.address ?? "")).toMatchObject({ at: "library", items: ["feather", "lens"] });
    expect(await s.chain.sessions(staged?.address ?? "")).toEqual([]);
    expect(await s.pool.float(true)).toBe(float0);
    // The attempt counts: the client waits its period, and the day's count went up.
    expect(await err(s.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("rate-limited");
    expect(s.pool.snapshot().days["2026-12-14"]?.passes).toBe(1);
    // The account is lent to the next client as it is: no new staging.
    const dos = s.chain.sent.filter((x) => x.types[0] === "/vm.m_call:Do").length;
    const { pass } = await s.pool.issue({ pub: newSessionKey().pub, client: "c2", source: "dispenser" });
    expect(pass.master).toBe(staged?.address);
    expect(s.chain.sent.filter((x) => x.types[0] === "/vm.m_call:Do").length).toBe(dos);
  });

  it("the same race on a full pass leaves the account idle at once, and the books balance", async () => {
    const funded = await r.pool.float(true);
    const k = newSessionKey();
    const exists = r.chain.exists.bind(r.chain);
    let first = true;
    r.chain.exists = async (a: string) => {
      if (a === k.address && first) {
        first = false;
        r.chain.balances.set(k.address, 1n);
        return false;
      }
      return exists(a);
    };
    expect(await err(r.pool.issue({ pub: k.pub, client: "c1", source: "dispenser" }))).toBe("bad-key");
    expect(r.pool.snapshot().slots.map((s) => s.status)).toEqual(["idle", "idle"]);
    expect(await r.chain.player((await r.sponsor.account(1)).address)).toBeNull();
    const rep = await r.pool.report();
    // The 1 ugnot went to the key's address, outside the pool.
    expect(BigInt(rep.floatUgnot) + BigInt(rep.burn.totalUgnot)).toBe(funded);
    expect(await err(r.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("rate-limited");
  });

  it("gives one client one pass when it sends many requests at once", async () => {
    const p = await rig({ size: 4 });
    const got = await Promise.all(Array.from({ length: 4 }, async () => err(p.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))));
    expect(got.filter((g) => g === "")).toHaveLength(1);
    expect(got.filter((g) => g === "has-pass")).toHaveLength(3);
    expect(p.pool.snapshot().slots.filter((s) => s.status === "leased")).toHaveLength(1);
    expect(p.pool.snapshot().days["2026-12-14"]?.passes).toBe(1);
    // Other clients are not held up by it.
    const others = await Promise.all(["c2", "c3", "c4"].map(async (c) => err(p.pool.issue({ pub: newSessionKey().pub, client: c, source: "dispenser" }))));
    expect(others).toEqual(["", "", ""]);
  });

  it("a flag read late bans the guest who sent it, not the next guest on that account", async () => {
    const one = await rig({ size: 1 });
    const a = await one.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    one.chain.height += 1;
    const flagHeight = one.chain.height;
    await one.pool.giveBack(a.pass.id, a.returnToken);
    const b = await one.pool.issue({ pub: newSessionKey().pub, client: "c2", source: "dispenser" });
    expect(b.pass.master).toBe(a.pass.master);
    // The watcher reaches A's flag only now.
    const closed = await one.pool.endForAbuse(a.pass.master, "flagged library (tx a)", flagHeight);
    expect(closed?.id).toBe(a.pass.id);
    expect(one.pool.slotOf(b.pass.master)?.status).toBe("leased");
    expect(one.pool.snapshot().clients["c1"]?.bannedFor).toBe("flagged library (tx a)");
    expect(one.pool.snapshot().clients["c2"]?.bannedUntil).toBe(0);
    // A flag inside B's own lease ends B's pass and bans B.
    one.chain.height += 1;
    await one.pool.endForAbuse(b.pass.master, "flagged tinker (tx b)", one.chain.height);
    expect(one.pool.slotOf(b.pass.master)?.status).toBe("idle");
    expect(one.pool.snapshot().clients["c2"]?.bannedFor).toBe("flagged tinker (tx b)");
    // A transaction at a height no pass held the account (the pool's own) bans no one.
    expect(await one.pool.endForAbuse(b.pass.master, "flagged x", 1)).toBeNull();
  });

  it("stops staging after repeated failures, holds the account, and resumes when an operator releases it", async () => {
    const s = await rig({ kind: "staged", capUgnot: 500_000n, reserveUgnot: 1_200_000n, prepared: 1 });
    s.chain.failNext = "spawn moved";
    expect(await s.pool.prepare()).toBe(0);
    expect(s.pool.snapshot().slots[0]?.status).toBe("dirty");
    for (let i = 2; i <= STAGING_FAILURE_LIMIT; i++) {
      s.chain.failNext = "spawn moved";
      await s.pool.sweep();
    }
    const held = s.pool.snapshot().slots.find((x) => x.status === "held");
    expect(held?.note).toMatch(/staging failed 3 times in a row/u);
    expect(s.pool.snapshot().stagingFailures).toBe(STAGING_FAILURE_LIMIT);
    // The sweeper leaves it alone and stages nothing more.
    const sent = s.chain.sent.length;
    await s.pool.sweep();
    await s.pool.sweep();
    expect(s.chain.sent.length).toBe(sent);
    expect(s.pool.snapshot().slots.find((x) => x.status === "held")).toBeDefined();
    expect(await err(s.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted", prepareNow: true }))).toBe("busy");
    expect((await s.pool.report()).passes.held).toBe(1);
    await s.pool.release(held?.index ?? 0, "ended by the operator");
    expect(s.pool.snapshot().stagingFailures).toBe(0);
    expect(await s.pool.prepare()).toBe(1);
  });

  it("stages nothing past the daily burn budget", async () => {
    const s = await rig({ kind: "staged", capUgnot: 500_000n, reserveUgnot: 1_200_000n, prepared: 2, dailyBurnUgnot: 1_000_000n });
    expect(await s.pool.prepare()).toBe(0);
    expect(s.chain.sent).toHaveLength(0);
  });

  it("the dispenser lends nothing while the watcher is behind; the minting tool still mints", async () => {
    const w = await rig({ maxWatchLag: 5 });
    w.chain.height += 10;
    expect(await err(w.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("busy");
    expect(w.pool.snapshot().clients["c1"]).toBeUndefined();
    await w.pool.issue({ pub: newSessionKey().pub, client: "", source: "minted" });
    await w.pool.setWatchFrom(w.chain.height + 1);
    await w.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect((await w.pool.report()).watch.lag).toBe(Math.max(0, w.chain.height - w.pool.watchFrom + 1));
  });

  it("keeps the key for client ids out of the state file", async () => {
    const raw = await readFile(r.store.path, "utf8");
    expect(raw).not.toMatch(/"salt"/u);
    expect(r.pool.clientSalt).toMatch(/^[0-9a-f]{64}$/u);
    const again = await Pool.open(r.chain, r.sponsor, r.store, { ...defaultConfig("full"), size: 2, floorUgnot: G, maxWatchLag: 0 }, () => undefined, () => r.now.ms);
    expect(again.clientSalt).toBe(r.pool.clientSalt);
    const other = await rig();
    expect(other.pool.clientSalt).not.toBe(r.pool.clientSalt);
  });

  it("treats a step a crash interrupted as dirty on the next start", async () => {
    const k = newSessionKey();
    const { pass } = await r.pool.issue({ pub: k.pub, client: "", source: "minted" });
    const s = JSON.parse(await readFile(r.store.path, "utf8")) as { slots: { address: string; status: string }[] };
    for (const x of s.slots) if (x.address === pass.master) x.status = "leasing";
    await writeFile(r.store.path, JSON.stringify(s));
    const again = await Pool.open(r.chain, r.sponsor, r.store, { ...defaultConfig("full"), size: 2, floorUgnot: G, maxWatchLag: 0 }, () => undefined, () => r.now.ms);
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
    r.chain.spend(p2.master, k2.address, 1_490_000n);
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
    const s = await rig({ kind: "staged", capUgnot: 500_000n, reserveUgnot: 1_200_000n, prepared: 1 });
    expect(await err(s.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" }))).toBe("pool-empty");
    expect(await s.pool.prepare()).toBe(1);
    expect(s.chain.sent.filter((x) => x.types[0] === "/vm.m_call:Do")).toHaveLength(9);
    const { pass } = await s.pool.issue({ pub: newSessionKey().pub, client: "c1", source: "dispenser" });
    expect(pass).toMatchObject({ kind: "staged", start: "library", spendLimit: "500000" });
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
    expect(list.about).toMatch(/not users/u);
    expect(JSON.stringify(list)).not.toMatch(/salt|client/u);
  });
});
