import { describe, expect, it } from "vitest";
import {
  type AdenaMessage, type KeyPair, type MasterSigner, type SessionInfo, type SessionSigner, type Simulation, type TxOutcome,
  type VaultMeta, WarrenTxError, newSessionKey, toBase64,
} from "@warren/session-signer";
import { createSessionManager, joinMessage, numbersOf, pendingSlot, sessionCommandSigner, staleWhy } from "../src/play/session.ts";
import { chipState, gnotShort, leftNow, span } from "../src/session/describe.ts";
import { GRANT_DEFAULT, type SessionNumbers, type SessionView } from "../src/session/types.ts";
import { WORLD } from "./helpers.ts";

const MASTER = newSessionKey().address;
const CHAIN = "dev";
const T0 = 1_800_000_000;

function outcome(): TxOutcome {
  return { hash: "h", height: 7, returns: [], events: [], gasUsed: 1n, gasWanted: 2n, feeUgnot: 3n, depositUgnot: 0n };
}

function info(key: KeyPair, o: Partial<SessionInfo> = {}): SessionInfo {
  return {
    address: key.address, master: MASTER, accountNumber: "9", sequence: "0", expiresAt: T0 + 7 * 86_400,
    spendLimit: 5_000_000n, spendPeriod: 86_400, spendUsed: 0n, spendReset: T0, allowPaths: [`vm/exec:${WORLD}`], ...o,
  };
}

function nums(o: Partial<SessionNumbers> = {}): SessionNumbers {
  return {
    address: "g1x", expiresAt: T0 + 7 * 86_400, spendLimit: 5_000_000n, spendPeriod: 86_400, spendUsed: 0n, spendReset: T0,
    left: 5_000_000n, refillsAt: T0 + 86_400, chainNow: T0, readAt: 0, allowPaths: [`vm/exec:${WORLD}`], ...o,
  };
}

/** A chain, a vault and a wallet, in memory. */
function world(o: { stored?: KeyPair | "unreadable"; pending?: KeyPair; onChain?: (k: string) => SessionInfo | null; send?: (msgs: readonly AdenaMessage[]) => Promise<TxOutcome> } = {}) {
  const id = `session:${CHAIN}:${MASTER}` as const;
  const chain = new Map<string, SessionInfo>();
  const vault = new Map<string, KeyPair>();
  const keys: KeyPair[] = [];
  const views: SessionView[] = [];
  const sent: AdenaMessage[][] = [];
  const pendingKey = `session:${CHAIN}:${pendingSlot(MASTER)}` as const;
  const slot = (m: string): `session:${string}:${string}` => `session:${CHAIN}:${m}`;
  const meta = (k: KeyPair, at: `session:${string}:${string}` = id): VaultMeta => ({ id: at, address: k.address, pubB64: Buffer.from(k.pub).toString("base64"), createdAt: 0 });
  const keyOf = (b64: string): KeyPair | undefined => keys.find((k) => Buffer.from(b64, "base64").subarray(2).equals(Buffer.from(k.pub)));
  if (o.stored && o.stored !== "unreadable") {
    keys.push(o.stored);
    vault.set(id, o.stored);
    const on = o.onChain ? o.onChain(o.stored.address) : info(o.stored);
    if (on) chain.set(o.stored.address, on);
  }
  if (o.pending) {
    keys.push(o.pending);
    vault.set(pendingKey, o.pending);
  }
  const wallet: MasterSigner = {
    address: MASTER,
    simulate: () => Promise.resolve({ gasUsed: 1n, events: [], depositUgnot: 0n }),
    send: async (msgs) => {
      sent.push([...msgs]);
      if (o.send) return o.send(msgs);
      // the chain applies grants and revokes
      for (const m of msgs) {
        if (m.type === "/auth.m_create_session") {
          const k = keyOf(m.value.session_key.value);
          if (k) chain.set(k.address, info(k, { expiresAt: Number(m.value.expires_at), spendLimit: BigInt(m.value.spend_limit.replace("ugnot", "")), pubKeyB64: toBase64(k.pub) }));
        } else if (m.type === "/auth.m_revoke_session") {
          const k = keyOf(m.value.session_key.value);
          if (k) chain.delete(k.address);
        }
      }
      return outcome();
    },
  };
  const m = createSessionManager({
    chainId: CHAIN, worldPath: WORLD, master: MASTER,
    rpc: {
      status: () => Promise.resolve({ chainId: CHAIN, height: 10, time: T0 }),
      session: (_m, s) => Promise.resolve(chain.get(s) ?? null),
      sessions: () => Promise.resolve([...chain.values()]),
    },
    vault: {
      loadSession: (_c, m) => {
        if (o.stored === "unreadable" && m === MASTER) return Promise.reject(new Error("cannot unwrap"));
        const k = vault.get(slot(m));
        return Promise.resolve(k ? { key: k, meta: meta(k, slot(m)) } : null);
      },
      saveSession: (_c, m, k) => { vault.set(slot(m), k); return Promise.resolve(meta(k, slot(m))); },
      remove: (x) => { vault.delete(x); return Promise.resolve(); },
    },
    wallet,
    newKey: () => { const k = newSessionKey(); keys.push(k); return k; },
    makeSigner: (k) => fakeSigner(k),
    onView: (v) => { views.push(v); },
    now: () => 0,
  });
  return { m, chain, vault, views, sent, id, pendingKey, keys };
}

function fakeSigner(k: KeyPair, calls: string[] = []): SessionSigner {
  return {
    address: k.address, master: MASTER, chainId: CHAIN,
    info: () => Promise.reject(new Error("unused")),
    simulate: (func, args) => { calls.push(`sim ${func}(${args.join(",")})`); return Promise.resolve<Simulation>({ gasUsed: 1n, events: [], depositUgnot: 0n }); },
    send: (func, args) => { calls.push(`send ${func}(${args.join(",")})`); return Promise.resolve(outcome()); },
  };
}

describe("the session manager (§3.7)", () => {
  it("has no session without a stored key", async () => {
    const w = world();
    expect((await w.m.restore()).s).toBe("none");
    expect(w.m.signer()).toBeNull();
  });

  it("restores a stored key whose session is live, and signs with it", async () => {
    const key = newSessionKey();
    const w = world({ stored: key });
    const v = await w.m.restore();
    expect(v.s).toBe("active");
    expect(w.m.signer()?.route).toBe("session");
    expect(w.m.allowanceLeft()).toBe(5_000_000n);
  });

  it("drops a key whose session the chain no longer has", async () => {
    const key = newSessionKey();
    const w = world({ stored: key, onChain: () => null });
    expect(await w.m.restore()).toEqual({ s: "stale", why: "revoked", info: null });
    expect(w.vault.size).toBe(0);
  });

  it("sets aside a session that reaches beyond the world, and an expired one", async () => {
    const a = world({ stored: newSessionKey(), onChain: (k) => ({ ...info(newSessionKey()), address: k, allowPaths: ["vm/exec:gno.land/r/other"] }) });
    expect((await a.m.restore()).s === "stale" && a.m.view()).toMatchObject({ why: "wrong-scope" });
    expect(a.vault.size).toBe(0);
    const b = world({ stored: newSessionKey(), onChain: (k) => ({ ...info(newSessionKey()), address: k, expiresAt: T0 + 30 }) });
    expect(await b.m.restore()).toMatchObject({ s: "stale", why: "expired" });
    expect(b.m.signer()).toBeNull();
    // an expired key stays in the vault, to be revoked on renewal
    expect(b.vault.size).toBe(1);
  });

  it("treats an unreadable vault record as a lost key", async () => {
    const w = world({ stored: "unreadable" });
    expect(await w.m.restore()).toEqual({ s: "stale", why: "key-lost", info: null });
  });

  it("grants with Join in one approval and keeps the key only after it lands", async () => {
    const w = world();
    await w.m.restore();
    await w.m.grant(GRANT_DEFAULT, [joinMessage(MASTER, WORLD, "wren")], "warren: join");
    expect(w.sent).toHaveLength(1);
    const msgs = w.sent.at(0) ?? [];
    expect(msgs.map((m) => m.type)).toEqual(["/vm.m_call", "/auth.m_create_session"]);
    const g = msgs.at(1);
    if (g?.type !== "/auth.m_create_session") throw new Error("no grant");
    expect(g.value.allow_paths).toEqual([`vm/exec:${WORLD}`]);
    expect(g.value.spend_limit).toBe("5000000ugnot");
    expect(g.value.spend_period).toBe("86400");
    expect(g.value.expires_at).toBe(String(T0 + 7 * 86_400));
    expect(w.vault.size).toBe(1);
    expect(w.m.view().s).toBe("active");
  });

  it("revokes the old key in the renewal's approval", async () => {
    const old = newSessionKey();
    const w = world({ stored: old });
    await w.m.restore();
    await w.m.grant({ spendLimitUgnot: 20_000_000n, days: 30 });
    expect(w.sent.at(0)?.map((m) => m.type)).toEqual(["/auth.m_revoke_session", "/auth.m_create_session"]);
    expect(w.chain.has(old.address)).toBe(false);
    expect(w.vault.get(w.id)?.address).not.toBe(old.address);
  });

  it("keeps the old state when the approval is declined", async () => {
    const old = newSessionKey();
    const w = world({ stored: old, send: () => Promise.reject(new WarrenTxError({ code: "rejected", message: "You declined in Adena." })) });
    await w.m.restore();
    await expect(w.m.grant(GRANT_DEFAULT)).rejects.toThrow("declined");
    expect(w.m.view().s).toBe("active");
    expect(w.vault.get(w.id)?.address).toBe(old.address);
  });

  it("revokes on chain, then forgets the key", async () => {
    const key = newSessionKey();
    const w = world({ stored: key });
    await w.m.restore();
    await w.m.revoke();
    expect(w.sent.at(0)?.map((m) => m.type)).toEqual(["/auth.m_revoke_session"]);
    expect(w.m.view()).toEqual({ s: "none" });
    expect(w.vault.size).toBe(0);
    expect(w.m.signer()).toBeNull();
  });

  it("revoking a session the chain already dropped sends nothing", async () => {
    const key = newSessionKey();
    const w = world({ stored: key });
    await w.m.restore();
    w.chain.clear();
    expect(await w.m.revoke()).toBeNull();
    expect(w.sent).toHaveLength(0);
  });

  it("marks the session expired when the chain says so", async () => {
    const w = world({ stored: newSessionKey() });
    await w.m.restore();
    w.m.noteError(new WarrenTxError({ code: "session-expired", message: "Your play session expired." }));
    expect(w.m.view()).toMatchObject({ s: "stale", why: "expired" });
  });
});

describe("a play session's key is never lost while its session is live (WS-6)", () => {
  it("keeps the grant's key aside before the wallet sees it, and drops it when nothing was sent", async () => {
    let seen: string[] = [];
    const w = world({
      send: () => {
        seen = [...w.vault.keys()];
        return Promise.reject(new WarrenTxError({ code: "rejected", message: "You declined in Adena." }));
      },
    });
    await w.m.restore();
    await expect(w.m.grant(GRANT_DEFAULT)).rejects.toThrow("declined");
    expect(seen).toEqual([w.pendingKey]);
    expect(w.vault.size).toBe(0);
  });

  it("keeps the key of a grant whose answer was lost, and adopts it once the chain has its session", async () => {
    const w = world({ send: () => Promise.reject(new WarrenTxError({ code: "unconfirmed", sentHash: "aGFzaA==", message: "Sent, but not confirmed yet." })) });
    await w.m.restore();
    await expect(w.m.grant(GRANT_DEFAULT)).rejects.toThrow("not confirmed");
    const k = w.vault.get(w.pendingKey);
    if (!k) throw new Error("the pending key was dropped");
    // the grant landed after all; the next page load finds it
    w.chain.set(k.address, info(k));
    expect((await w.m.restore()).s).toBe("active");
    expect(w.vault.get(w.id)?.address).toBe(k.address);
    expect(w.vault.has(w.pendingKey)).toBe(false);
  });

  it("drops a pending key whose grant never landed", async () => {
    const w = world({ pending: newSessionKey() });
    expect((await w.m.restore()).s).toBe("none");
    expect(w.vault.size).toBe(0);
  });

  it("revokes sessions of this world whose key is lost, in the same approval, and only those", async () => {
    const mine = newSessionKey();
    const lost = newSessionKey();
    const elsewhere = newSessionKey();
    const w = world({ stored: mine });
    w.keys.push(lost, elsewhere);
    w.chain.set(lost.address, info(lost, { pubKeyB64: toBase64(lost.pub) }));
    w.chain.set(elsewhere.address, info(elsewhere, { pubKeyB64: toBase64(elsewhere.pub), allowPaths: ["vm/exec:gno.land/r/other"] }));
    await w.m.restore();
    expect(await w.m.orphans()).toBe(1);
    await w.m.revoke();
    expect(w.sent.at(0)?.map((m) => m.type)).toEqual(["/auth.m_revoke_session", "/auth.m_revoke_session"]);
    expect(w.chain.has(mine.address)).toBe(false);
    expect(w.chain.has(lost.address)).toBe(false);
    // a session another app made for another realm is not Warren's to revoke
    expect(w.chain.has(elsewhere.address)).toBe(true);
  });

  it("a renewal revokes lost sessions of this world too (no SessionLimitError from Warren's own leftovers)", async () => {
    const lost = newSessionKey();
    const w = world();
    w.keys.push(lost);
    w.chain.set(lost.address, info(lost, { pubKeyB64: toBase64(lost.pub) }));
    await w.m.restore();
    await w.m.grant(GRANT_DEFAULT);
    expect(w.sent.at(0)?.map((m) => m.type)).toEqual(["/auth.m_revoke_session", "/auth.m_create_session"]);
    expect(w.chain.has(lost.address)).toBe(false);
  });
});

describe("the session's command signer", () => {
  it("sends only world calls with nothing attached", async () => {
    const key = newSessionKey();
    const calls: string[] = [];
    const s = sessionCommandSigner(fakeSigner(key, calls), WORLD);
    await s.simulate(joinMessage(MASTER, WORLD, "x"), 1n);
    await s.send({ type: "/vm.m_call", value: { caller: MASTER, send: "", max_deposit: "500000ugnot", pkg_path: WORLD, func: "Do", args: ["look"] } }, { gasUsed: 1n, events: [], depositUgnot: 0n }, "");
    expect(calls).toEqual(["sim Join(x)", "send Do(look)"]);
    const tip = { type: "/vm.m_call" as const, value: { caller: MASTER, send: "100000ugnot", max_deposit: "500000ugnot", pkg_path: WORLD, func: "Tip", args: ["threshold"] } };
    expect(() => s.simulate(tip, 1n)).toThrow(/only sends commands to the Warren world/);
    const other = { type: "/vm.m_call" as const, value: { ...tip.value, send: "", pkg_path: "gno.land/r/other" } };
    expect(() => s.simulate(other, 1n)).toThrow(WarrenTxError);
  });
});

describe("session numbers", () => {
  it("judges scope and expiry by chain time", () => {
    const k = newSessionKey();
    expect(staleWhy(info(k), WORLD, T0)).toBeNull();
    expect(staleWhy(info(k, { expiresAt: T0 + 59 }), WORLD, T0)).toBe("expired");
    expect(staleWhy(info(k, { allowPaths: [`vm/exec:${WORLD}`, "vm/exec:gno.land/r/x"] }), WORLD, T0)).toBe("wrong-scope");
    expect(staleWhy(info(k, { allowPaths: ["vm/exec:gno.land/r/nym-warren001/world"] }), WORLD, T0)).toBe("wrong-scope");
  });

  it("counts the allowance and its refill", () => {
    const k = newSessionKey();
    const n = numbersOf(info(k, { spendUsed: 1_200_000n }), T0 + 100, 0);
    expect(n.left).toBe(3_800_000n);
    expect(n.refillsAt).toBe(T0 + 86_400);
    expect(leftNow(n, 1000 * 3600)).toBe(3_800_000n);
    expect(leftNow(n, 1000 * 86_400)).toBe(5_000_000n);
  });
});

describe("the session chip (§5.9)", () => {
  it("says what is left and for how long", () => {
    expect(chipState("session", { s: "active", info: nums({ left: 4_219_900n }) }, 0)).toEqual({ text: "4.21 GNOT left today · 7d 0h", short: "4.21 GNOT", tone: "moss" });
    expect(chipState("session", { s: "active", info: nums({ left: 900_000n }) }, 0).tone).toBe("gold");
    expect(chipState("session", { s: "active", info: nums({ left: 0n, refillsAt: null }) }, 0)).toMatchObject({ tone: "ember", short: "0 GNOT" });
    expect(chipState("session", { s: "active", info: nums({ expiresAt: T0 + 1800 }) }, 0).tone).toBe("gold");
    expect(chipState("session", { s: "active", info: nums({ expiresAt: T0 }) }, 0).text).toBe("Session expired");
    expect(chipState("session", { s: "none" }, 0)).toMatchObject({ text: "No play session", tone: "ember" });
    expect(chipState("session", { s: "stale", why: "revoked", info: null }, 0).text).toBe("Session revoked");
    expect(chipState("wallet", { s: "none" }, 0).text).toMatch(/every command asks Adena/);
    expect(chipState("burner", { s: "none" }, 0).text).toBe("Burner key");
  });

  it("formats spans and short amounts", () => {
    expect(span(30)).toBe("under a minute");
    expect(span(42 * 60)).toBe("42m");
    expect(span(3 * 3600 + 5 * 60)).toBe("3h 5m");
    expect(span(6 * 86_400 + 23 * 3600 + 59)).toBe("6d 23h");
    expect(gnotShort(4_908_500n)).toBe("4.9");
    expect(gnotShort(5_000_000n)).toBe("5");
    expect(gnotShort(9_999n)).toBe("<0.01");
    expect(gnotShort(0n)).toBe("0");
  });
});
