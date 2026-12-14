// Keys and addresses (docs/design-web.md §4.2). secp256k1 keys from
// @noble/curves, tm2 addresses (bech32 "g" of RIPEMD160(SHA256(pub33))),
// and BIP-39 mnemonics derived at m/44'/118'/0'/0/i, the path gnokey and
// Adena use, so a burner's words import into either later.

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { HDKey } from "@scure/bip32";
import { generateMnemonic, mnemonicToSeed, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { bech32 } from "@scure/base";

import { fromBase64 } from "./result.ts";

/** A secp256k1 key: 32-byte secret, 33-byte compressed public key, tm2 address. */
export interface KeyPair {
  readonly priv: Uint8Array;
  readonly pub: Uint8Array;
  readonly address: string;
}

export const ADDRESS_PREFIX = "g";

/** BIP-44 path of account `index` (coin type 118, as gnokey and Adena). */
export function hdPath(index = 0): string {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 0x80000000) throw new RangeError("bad account index");
  return `m/44'/118'/0'/0/${String(index)}`;
}

/** The tm2 address of a compressed secp256k1 public key. */
export function addressFromPubKey(pub: Uint8Array, prefix = ADDRESS_PREFIX): string {
  if (pub.length !== 33) throw new RangeError("expected a 33-byte compressed public key");
  return bech32.encode(prefix, bech32.toWords(ripemd160(sha256(pub))));
}

/** Whether `s` is a well-formed tm2 address with the given prefix (20-byte payload, valid checksum). */
export function isAddress(s: string, prefix = ADDRESS_PREFIX): boolean {
  if (s.length !== prefix.length + 39 || s !== s.toLowerCase()) return false;
  try {
    const { prefix: p, words } = bech32.decode(s as `${string}1${string}`);
    return p === prefix && bech32.fromWords(words).length === 20;
  } catch {
    return false;
  }
}

/** The key pair of a 32-byte secret. */
export function keyFromPrivate(priv: Uint8Array): KeyPair {
  if (!secp256k1.utils.isValidSecretKey(priv)) throw new RangeError("not a valid secp256k1 secret key");
  const pub = secp256k1.getPublicKey(priv, true);
  return { priv: Uint8Array.from(priv), pub, address: addressFromPubKey(pub) };
}

/** A fresh random session key (CSPRNG via WebCrypto). Make a new one for every grant. */
export function newSessionKey(): KeyPair {
  return keyFromPrivate(secp256k1.utils.randomSecretKey());
}

/** A fresh 24-word English BIP-39 mnemonic (256 bits of entropy). */
export function newMnemonic(): string {
  return generateMnemonic(wordlist, 256);
}

/** Normalise and check a mnemonic: lowercase words separated by single spaces. */
export function normalizeMnemonic(words: string): string {
  const m = words.trim().toLowerCase().split(/\s+/u).join(" ");
  if (!validateMnemonic(m, wordlist)) throw new RangeError("not a valid BIP-39 mnemonic");
  return m;
}

/** The key at m/44'/118'/0'/0/index of a BIP-39 mnemonic (no passphrase). */
export async function keyFromMnemonic(words: string, index = 0): Promise<KeyPair> {
  const seed = await mnemonicToSeed(normalizeMnemonic(words));
  const node = HDKey.fromMasterSeed(seed).derive(hdPath(index));
  const priv = node.privateKey;
  if (priv === null) throw new RangeError("derivation produced no private key");
  return keyFromPrivate(priv);
}

/**
 * The raw 33-byte public key from what wallets hand out: base64 of the raw
 * key (Adena's GetAccount `publicKey.value`) or of PubKeySecp256k1{key}
 * (`0a 21` + key, the proto form inside an Any).
 */
export function pubKeyFromBase64(b64: string): Uint8Array {
  const bytes = fromBase64(b64);
  const raw = bytes.length === 35 && bytes[0] === 0x0a && bytes[1] === 0x21 ? bytes.subarray(2) : bytes;
  if (raw.length !== 33 || !secp256k1.utils.isValidPublicKey(raw, true)) {
    throw new RangeError("not a compressed secp256k1 public key");
  }
  return Uint8Array.from(raw);
}


const ANY_PREFIX = Uint8Array.from([0x0a, 0x13, ...new TextEncoder().encode("/tm.PubKeySecp256k1"), 0x12, 0x23, 0x0a, 0x21]);

/**
 * The raw 33-byte public key from gnokey's bech32 form (`gpub1…`, as
 * `gnokey list` prints it): an amino Any of /tm.PubKeySecp256k1. Throws a
 * RangeError for anything else.
 */
export function pubKeyFromBech32(s: string): Uint8Array {
  let words: number[];
  try {
    const d = bech32.decode(s as `${string}1${string}`, 200);
    if (d.prefix !== "gpub") throw new RangeError("not a gpub key");
    words = d.words;
  } catch {
    throw new RangeError("not a bech32 gpub public key");
  }
  const bytes = bech32.fromWords(words);
  if (bytes.length !== ANY_PREFIX.length + 33 || ANY_PREFIX.some((b, i) => bytes[i] !== b)) throw new RangeError("not a secp256k1 gpub key");
  const raw = Uint8Array.from(bytes.slice(ANY_PREFIX.length));
  if (!secp256k1.utils.isValidPublicKey(raw, true)) throw new RangeError("not a compressed secp256k1 public key");
  return raw;
}
