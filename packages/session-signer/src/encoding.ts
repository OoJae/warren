// Byte helpers that do not need Node's Buffer (the browser has none).

import { sha256 } from "@noble/hashes/sha2.js";

import { fromBase64 } from "./result.ts";

/** Standard base64 of bytes. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export { fromBase64 };

const HEX64 = /^(?:0x)?[0-9a-fA-F]{64}$/u;
const B64_32 = /^[A-Za-z0-9+/]{43}=$/u;

/**
 * A tx hash as the JSON-RPC `tx` method takes it (base64 of the 32-byte
 * SHA-256), from base64 or hex (tm2-js-client 4.x reports hashes in
 * uppercase hex; the RPC and Adena's docs use base64).
 */
export function normalizeTxHash(hash: string): string {
  const h = hash.trim();
  if (B64_32.test(h)) return h;
  if (HEX64.test(h)) {
    const hex = h.startsWith("0x") ? h.slice(2) : h;
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return toBase64(out);
  }
  throw new RangeError("not a transaction hash");
}

/** The hash a node gives a transaction: base64(SHA-256(tx bytes)). */
export function txHash(txBytes: Uint8Array): string {
  return toBase64(sha256(txBytes));
}

/** UTF-8 text of bytes (invalid sequences become U+FFFD). */
export function utf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}
