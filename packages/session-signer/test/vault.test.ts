import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  VaultError, burnerId, keyFromMnemonic, newMnemonic, newSessionKey, openVault, pubOf, sessionId, toBase64, type VaultGrant,
} from "../src/index.ts";
import { MASTER, WORLD } from "./helpers.ts";

const grant: VaultGrant = { expiresAt: 1_800_000_000, spendLimit: "5000000ugnot", spendPeriod: 86_400, allowPaths: [`vm/exec:${WORLD}`] };

function raw(idb: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = idb.open(name);
    r.onsuccess = () => { resolve(r.result); };
    r.onerror = () => { reject(r.error ?? new Error("open failed")); };
  });
}

function get<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => { resolve(r.result); };
    r.onerror = () => { reject(r.error ?? new Error("request failed")); };
  });
}

describe("vault", () => {
  it("keeps a session key per (chain, master) and gives it back", async () => {
    const idb = new IDBFactory();
    const v = await openVault({ indexedDB: idb, now: () => 42 });
    const k = newSessionKey();
    const meta = await v.saveSession("dev", MASTER, k, grant);
    expect(meta).toEqual({ id: sessionId("dev", MASTER), address: k.address, pubB64: toBase64(k.pub), createdAt: 42, grant });
    expect(pubOf(meta)).toEqual(k.pub);
    const got = await v.loadSession("dev", MASTER);
    expect(got?.key).toEqual(k);
    expect(got?.meta).toEqual(meta);
    expect(await v.loadSession("test12", MASTER)).toBeNull();
    // A new grant replaces the old key.
    const k2 = newSessionKey();
    await v.saveSession("dev", MASTER, k2);
    expect((await v.loadSession("dev", MASTER))?.key.address).toBe(k2.address);
    expect(await v.list()).toHaveLength(1);
    await v.remove(sessionId("dev", MASTER));
    expect(await v.loadSession("dev", MASTER)).toBeNull();
    v.close();
  });

  it("keeps a burner's words, normalised", async () => {
    const v = await openVault({ indexedDB: new IDBFactory() });
    const words = newMnemonic();
    const meta = await v.saveBurner("dev", `  ${words.toUpperCase()} `);
    expect(meta.id).toBe(burnerId("dev"));
    const got = await v.loadBurner("dev");
    expect(got?.mnemonic).toBe(words);
    expect(got?.key.address).toBe((await keyFromMnemonic(words)).address);
    await expect(v.saveBurner("dev", "not a mnemonic")).rejects.toThrow(RangeError);
    // a second burner never replaces the first (WS-10): the first is the only copy of its player
    await expect(v.saveBurner("dev", newMnemonic())).rejects.toThrow(VaultError);
    expect((await v.loadBurner("dev"))?.mnemonic).toBe(words);
    v.close();
  });

  it("stores ciphertext only, under a wrapping key nobody can export", async () => {
    const idb = new IDBFactory();
    const v = await openVault({ indexedDB: idb });
    const k = newSessionKey();
    await v.saveSession("dev", MASTER, k, grant);
    const entries = await v.list();
    expect(JSON.stringify(entries)).not.toContain(toBase64(k.priv));
    // no ciphertext field in the listing (not a substring test: a random g1 address can contain "ct")
    for (const e of entries) expect(Object.keys(e)).not.toContain("ct");
    v.close();

    const db = await raw(idb, "warren-keys");
    const record = await get(db.transaction("keys").objectStore("keys").get(sessionId("dev", MASTER))) as { ct: ArrayBuffer; iv: Uint8Array };
    const bytes = new Uint8Array(record.ct);
    expect(bytes).toHaveLength(32 + 16); // secret + GCM tag
    expect(toBase64(bytes)).not.toContain(toBase64(k.priv).slice(0, 12));
    expect(record.iv).toHaveLength(12);
    const wrap = await get(db.transaction("wrap").objectStore("wrap").get("aes-gcm-256")) as CryptoKey;
    expect(wrap.extractable).toBe(false);
    expect(wrap.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    await expect(crypto.subtle.exportKey("raw", wrap)).rejects.toThrow();
    db.close();
  });

  it("binds each record to its id: a record moved to another id does not decrypt", async () => {
    const idb = new IDBFactory();
    const v = await openVault({ indexedDB: idb });
    await v.saveSession("dev", MASTER, newSessionKey());
    v.close();
    const db = await raw(idb, "warren-keys");
    const rec = await get(db.transaction("keys").objectStore("keys").get(sessionId("dev", MASTER))) as Record<string, unknown>;
    const other = newSessionKey().address;
    const tx = db.transaction("keys", "readwrite");
    tx.objectStore("keys").put({ ...rec, id: sessionId("dev", other) });
    const bad = new Uint8Array(rec["ct"] as ArrayBuffer);
    bad[0] = (bad[0] ?? 0) ^ 1;
    tx.objectStore("keys").put({ ...rec, ct: bad.buffer });
    await new Promise((r) => { tx.oncomplete = r; });
    db.close();

    const v2 = await openVault({ indexedDB: idb });
    await expect(v2.loadSession("dev", other)).rejects.toThrow(VaultError);
    await expect(v2.loadSession("dev", MASTER)).rejects.toThrow(VaultError);
    v2.close();
  });

  it("reuses one wrapping key across opens, even when two open at once", async () => {
    const idb = new IDBFactory();
    const [a, b] = await Promise.all([openVault({ indexedDB: idb }), openVault({ indexedDB: idb })]);
    const k = newSessionKey();
    await a.saveSession("dev", MASTER, k);
    expect((await b.loadSession("dev", MASTER))?.key.address).toBe(k.address);
    a.close();
    b.close();
    const c = await openVault({ indexedDB: idb });
    expect((await c.loadSession("dev", MASTER))?.key.address).toBe(k.address);
    c.close();
  });
});
