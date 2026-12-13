// The key vault (docs/design-web.md §4.2): IndexedDB "warren-keys", one
// non-extractable AES-GCM-256 wrapping key (stored by structured clone, so
// no code can read its bytes), and one record per key, encrypted with that
// key and bound to its record id as additional data.
//
// What this protects, honestly: very little at rest. "Non-extractable"
// stops page code from reading the wrapping key's bytes, but the browser
// keeps those bytes in the same profile directory as the ciphertext, so a
// copy of the profile (a backup, a synced or stolen disk, malware, another
// OS user who can read it) can decrypt every record. Nor does it protect
// against code running in this origin (XSS, a malicious dependency, an
// injected extension script), which can simply ask the browser to decrypt.
// It does keep raw keys out of anything that dumps storage as data (a
// devtools export, a careless log, a sync of localStorage) and binds each
// record to its id. The real limits are on chain: a session's allow-path,
// spend limit and expiry, and revocation; and a burner is meant to hold
// pocket money only.

import { fromBase64, toBase64 } from "./encoding.ts";
import { keyFromMnemonic, keyFromPrivate, normalizeMnemonic, type KeyPair } from "./keys.ts";

export type VaultId = `session:${string}:${string}` | `burner:${string}`;

/** The grant a session key was made with, kept so the UI can show it without a chain read. */
export interface VaultGrant {
  readonly expiresAt: number;
  readonly spendLimit: string;
  readonly spendPeriod: number;
  readonly allowPaths: readonly string[];
}

/** What a record says in the clear. Never the secret. */
export interface VaultMeta {
  readonly id: VaultId;
  readonly address: string;
  readonly pubB64: string;
  readonly createdAt: number;
  readonly grant?: VaultGrant;
}

interface VaultRecord extends VaultMeta {
  /** 12 random bytes, fresh for every write. */
  readonly iv: Uint8Array;
  /** AES-GCM(secret), additionalData = UTF-8(id). */
  readonly ct: ArrayBuffer;
}

export interface Vault {
  /** Store the session key for (chainId, master), replacing any earlier one. */
  saveSession(chainId: string, master: string, key: KeyPair, grant?: VaultGrant): Promise<VaultMeta>;
  loadSession(chainId: string, master: string): Promise<{ readonly key: KeyPair; readonly meta: VaultMeta } | null>;
  /**
   * Store a burner's mnemonic for chainId. Never replaces one: a burner is
   * the only copy of a player and its GNOT, so a second save for the same
   * chain fails with VaultError (remove the old one first, on purpose).
   */
  saveBurner(chainId: string, mnemonic: string): Promise<VaultMeta>;
  loadBurner(chainId: string): Promise<{ readonly mnemonic: string; readonly key: KeyPair; readonly meta: VaultMeta } | null>;
  /** Every record's clear metadata. */
  list(): Promise<VaultMeta[]>;
  remove(id: VaultId): Promise<void>;
  close(): void;
}

export interface VaultOptions {
  /** Defaults to globalThis.indexedDB. */
  readonly indexedDB?: IDBFactory;
  /** Defaults to globalThis.crypto (WebCrypto). */
  readonly crypto?: Crypto;
  /** Database name (default "warren-keys"). */
  readonly name?: string;
  readonly now?: () => number;
}

export class VaultError extends Error {
  override readonly name = "VaultError";
}

export const sessionId = (chainId: string, master: string): VaultId => `session:${chainId}:${master}`;
export const burnerId = (chainId: string): VaultId => `burner:${chainId}`;

const WRAP = "wrap";
const KEYS = "keys";
const WRAP_KEY = "aes-gcm-256";

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => { resolve(r.result); };
    r.onerror = () => { reject(r.error ?? new VaultError("IndexedDB request failed")); };
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => { resolve(); };
    tx.onerror = () => { reject(tx.error ?? new VaultError("IndexedDB transaction failed")); };
    tx.onabort = () => { reject(tx.error ?? new VaultError("IndexedDB transaction aborted")); };
  });
}

function isCryptoKey(v: unknown): v is CryptoKey {
  return typeof v === "object" && v !== null && "algorithm" in v && "usages" in v && "extractable" in v;
}

function isRecord(v: unknown): v is VaultRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Partial<Record<keyof VaultRecord, unknown>>;
  return typeof r.id === "string" && typeof r.address === "string" && typeof r.pubB64 === "string"
    && r.iv instanceof Uint8Array && r.ct instanceof ArrayBuffer && typeof r.createdAt === "number";
}

function metaOf(r: VaultRecord): VaultMeta {
  return { id: r.id, address: r.address, pubB64: r.pubB64, createdAt: r.createdAt, ...(r.grant ? { grant: r.grant } : {}) };
}

/** Open (creating on first use) the vault. */
export async function openVault(opts: VaultOptions = {}): Promise<Vault> {
  const idb = opts.indexedDB ?? globalThis.indexedDB;
  const webCrypto = opts.crypto ?? globalThis.crypto;
  const subtle = webCrypto.subtle;
  const now = opts.now ?? Date.now;
  const open = idb.open(opts.name ?? "warren-keys", 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains(WRAP)) db.createObjectStore(WRAP);
    if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: "id" });
  };
  const db = await req(open);

  // One wrapping key per origin. `add` is atomic, so two tabs opening the
  // vault at once agree on one key; the loser rereads the winner's.
  const candidate = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const wrapKey = await (async (): Promise<CryptoKey> => {
    const existing: unknown = await req(db.transaction(WRAP).objectStore(WRAP).get(WRAP_KEY));
    if (isCryptoKey(existing)) return existing;
    try {
      const tx = db.transaction(WRAP, "readwrite");
      tx.objectStore(WRAP).add(candidate, WRAP_KEY);
      await done(tx);
      return candidate;
    } catch {
      const again: unknown = await req(db.transaction(WRAP).objectStore(WRAP).get(WRAP_KEY));
      if (isCryptoKey(again)) return again;
      throw new VaultError("could not create the vault's wrapping key");
    }
  })();
  if (wrapKey.extractable) throw new VaultError("the vault's wrapping key is extractable");

  const aad = (id: VaultId): Uint8Array<ArrayBuffer> => new TextEncoder().encode(id);

  async function put(id: VaultId, secret: Uint8Array, key: KeyPair, grant?: VaultGrant, mode: "put" | "add" = "put"): Promise<VaultMeta> {
    const iv = webCrypto.getRandomValues(new Uint8Array(12));
    const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(id) }, wrapKey, Uint8Array.from(secret));
    const record: VaultRecord = {
      id, address: key.address, pubB64: toBase64(key.pub), iv, ct, createdAt: now(), ...(grant ? { grant } : {}),
    };
    const tx = db.transaction(KEYS, "readwrite");
    if (mode === "add") {
      // a record already there fails the add and aborts the transaction: refuse, never overwrite
      tx.objectStore(KEYS).add(record);
      try {
        await done(tx);
      } catch {
        throw new VaultError(`vault already holds ${id}; it is never overwritten`);
      }
      return metaOf(record);
    }
    tx.objectStore(KEYS).put(record);
    await done(tx);
    return metaOf(record);
  }

  async function get(id: VaultId): Promise<{ secret: Uint8Array; record: VaultRecord } | null> {
    const raw: unknown = await req(db.transaction(KEYS).objectStore(KEYS).get(id));
    if (raw === undefined) return null;
    if (!isRecord(raw) || raw.id !== id) throw new VaultError(`vault record ${id} is malformed`);
    try {
      const iv = Uint8Array.from(raw.iv);
      const pt = await subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad(id) }, wrapKey, raw.ct);
      return { secret: new Uint8Array(pt), record: raw };
    } catch {
      throw new VaultError(`vault record ${id} could not be decrypted`);
    }
  }

  return {
    async saveSession(chainId, master, key, grant) {
      return put(sessionId(chainId, master), key.priv, keyFromPrivate(key.priv), grant);
    },
    async loadSession(chainId, master) {
      const got = await get(sessionId(chainId, master));
      if (!got) return null;
      const key = keyFromPrivate(got.secret);
      got.secret.fill(0);
      if (key.address !== got.record.address) throw new VaultError("vault record does not match its key");
      return { key, meta: metaOf(got.record) };
    },
    async saveBurner(chainId, mnemonic) {
      const words = normalizeMnemonic(mnemonic);
      return put(burnerId(chainId), new TextEncoder().encode(words), await keyFromMnemonic(words), undefined, "add");
    },
    async loadBurner(chainId) {
      const got = await get(burnerId(chainId));
      if (!got) return null;
      const mnemonic = new TextDecoder().decode(got.secret);
      got.secret.fill(0);
      const key = await keyFromMnemonic(mnemonic);
      if (key.address !== got.record.address || toBase64(key.pub) !== got.record.pubB64) {
        throw new VaultError("vault record does not match its key");
      }
      return { mnemonic, key, meta: metaOf(got.record) };
    },
    async list() {
      const all: unknown = await req(db.transaction(KEYS).objectStore(KEYS).getAll());
      return Array.isArray(all) ? all.filter(isRecord).map(metaOf) : [];
    },
    async remove(id) {
      const tx = db.transaction(KEYS, "readwrite");
      tx.objectStore(KEYS).delete(id);
      await done(tx);
    },
    close() {
      db.close();
    },
  };
}

/** The public key bytes of a vault record. */
export function pubOf(meta: VaultMeta): Uint8Array {
  return fromBase64(meta.pubB64);
}
