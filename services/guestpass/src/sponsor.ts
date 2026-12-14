// The sponsor: one BIP-39 mnemonic, read from a file whose path the
// operator gives (GUESTPASS_SPONSOR_FILE). Account 0 of it is the treasury,
// the one address the operator funds; accounts 1..n are the pool, each of
// which becomes one guest player at a time. The words never leave this
// module: nothing here logs them, puts them in an error, or returns them.

import { lstat, readFile, writeFile } from "node:fs/promises";
import { keyFromMnemonic, newMnemonic, normalizeMnemonic, type KeyPair } from "@warren/session-signer";

/** The most accounts one sponsor may have in its pool. */
export const MAX_POOL = 64;

export interface Sponsor {
  readonly treasury: KeyPair;
  /** Pool account i, 1 ≤ i ≤ MAX_POOL. */
  account(i: number): Promise<KeyPair>;
  /** The pool's addresses, accounts 1..n. */
  addresses(n: number): Promise<string[]>;
}

export class SponsorFileError extends Error {
  override readonly name = "SponsorFileError";
}

/**
 * Reads the sponsor's mnemonic from `path`. Refuses a file that others can
 * read (mode must be 600 or stricter), a link, or anything that is not a
 * BIP-39 mnemonic; the error says which, never what the file holds.
 */
export async function readSponsor(path: string): Promise<Sponsor> {
  if (path === "") throw new SponsorFileError("no sponsor file: set GUESTPASS_SPONSOR_FILE to the path of the sponsor's mnemonic");
  let st;
  try {
    st = await lstat(path);
  } catch {
    throw new SponsorFileError(`cannot read the sponsor file at ${path}`);
  }
  if (!st.isFile()) throw new SponsorFileError(`the sponsor file at ${path} is not a regular file`);
  if ((st.mode & 0o077) !== 0) throw new SponsorFileError(`the sponsor file at ${path} is readable by others; run chmod 600 on it`);
  let words: string;
  try {
    words = normalizeMnemonic(await readFile(path, "utf8"));
  } catch {
    throw new SponsorFileError(`the sponsor file at ${path} does not hold a valid BIP-39 mnemonic`);
  }
  return sponsorFromWords(words);
}

/** A sponsor from words already in memory (tests). */
export async function sponsorFromWords(words: string): Promise<Sponsor> {
  const w = normalizeMnemonic(words);
  const cache = new Map<number, KeyPair>();
  const derive = async (i: number): Promise<KeyPair> => {
    const hit = cache.get(i);
    if (hit) return hit;
    const k = await keyFromMnemonic(w, i);
    cache.set(i, k);
    return k;
  };
  const treasury = await derive(0);
  return {
    treasury,
    account: async (i) => {
      if (!Number.isSafeInteger(i) || i < 1 || i > MAX_POOL) throw new RangeError(`pool accounts are 1..${String(MAX_POOL)}`);
      return derive(i);
    },
    addresses: async (n) => {
      if (!Number.isSafeInteger(n) || n < 1 || n > MAX_POOL) throw new RangeError(`a pool has 1..${String(MAX_POOL)} accounts`);
      const out: string[] = [];
      for (let i = 1; i <= n; i++) out.push((await derive(i)).address);
      return out;
    },
  };
}

/** Writes a new 24-word mnemonic to `path` (mode 600). Never overwrites a file. */
export async function createSponsorFile(path: string): Promise<Sponsor> {
  const words = newMnemonic();
  try {
    await writeFile(path, `${words}\n`, { mode: 0o600, flag: "wx" });
  } catch {
    throw new SponsorFileError(`cannot create ${path}: it exists already, or its folder is missing`);
  }
  return sponsorFromWords(words);
}
