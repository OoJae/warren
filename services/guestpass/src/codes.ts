// What a guest gets, in two forms.
//
// From the dispenser, a pass holds no secret: the visitor's browser makes
// its own session key, sends only the public key, and gets back a Pass
// (JSON) naming the account that granted it.
//
// From the minting tool, a pass is a bearer code for someone the operator
// trusts with it in private (a judge): the session key itself, written
//
//   wgp1.<chain id>.<pool account>.<session private key, base64url, 43 chars>
//
// and, as a link, <app>/#guestpass=<code>. The fragment never reaches a
// server. Whoever holds the code plays the pass, so it is printed once and
// never stored.

import { isAddress, keyFromPrivate, type KeyPair } from "@warren/session-signer";

export const CODE_PREFIX = "wgp1";
export const LINK_KEY = "guestpass";
/** The memo every pool transaction carries, and the one a client should put on a guest's commands. */
export const GUEST_MEMO = "warren guest pass (team-funded)";

export type PassKind = "full" | "staged";

/** A pass as the dispenser returns it (and as the minting tool records it). Public: no secret. */
export interface Pass {
  readonly version: 1;
  /** A random id for this lease of the account. Never reused. */
  readonly id: string;
  readonly chainId: string;
  readonly world: string;
  /** The pool account that owns the player and pays: the caller of every command. */
  readonly master: string;
  /** The guest player's name. Not reserved by the world: tell guests apart by `master`, from the published pool list. */
  readonly name: string;
  /** The session key's address. */
  readonly session: string;
  /** Lifetime cap in ugnot: fees and storage deposits together (spend_period 0, so it never refills). */
  readonly spendLimit: string;
  /** Chain time, unix seconds. */
  readonly expiresAt: number;
  readonly kind: PassKind;
  /** Where the guest stands when the pass starts (a room slug). */
  readonly start: string;
  readonly memo: string;
}

const CHAIN_ID = /^[a-z0-9][a-z0-9-]{0,49}$/u;

function b64url(b: Uint8Array): string {
  return Buffer.from(b).toString("base64url");
}

export function encodePassCode(chainId: string, master: string, key: KeyPair): string {
  if (!CHAIN_ID.test(chainId)) throw new RangeError("chain id must be 1 to 50 of a-z, 0-9 and -");
  if (!isAddress(master)) throw new RangeError("master is not an address");
  return `${CODE_PREFIX}.${chainId}.${master}.${b64url(key.priv)}`;
}

export function passLink(appUrl: string, code: string): string {
  const u = new URL(appUrl);
  u.hash = `${LINK_KEY}=${code}`;
  return u.toString();
}

export interface ParsedCode {
  readonly chainId: string;
  readonly master: string;
  readonly key: KeyPair;
}

/** Parses a code, or a link holding one in its fragment. Throws RangeError on anything else. */
export function parsePassCode(input: string): ParsedCode {
  let s = input.trim();
  const at = s.indexOf(`#${LINK_KEY}=`);
  if (at >= 0) s = s.slice(at + LINK_KEY.length + 2);
  const parts = s.split(".");
  if (parts.length !== 4 || parts[0] !== CODE_PREFIX) throw new RangeError("not a guest pass code");
  const [, chainId = "", master = "", k = ""] = parts;
  if (!CHAIN_ID.test(chainId)) throw new RangeError("the code's chain id is malformed");
  if (!isAddress(master)) throw new RangeError("the code's account is not an address");
  if (!/^[A-Za-z0-9_-]{43}$/u.test(k)) throw new RangeError("the code's key is malformed");
  const priv = Uint8Array.from(Buffer.from(k, "base64url"));
  return { chainId, master, key: keyFromPrivate(priv) };
}
