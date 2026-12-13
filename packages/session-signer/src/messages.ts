// Messages in Adena's shape (docs/design-web.md §4.1, §4.3): what the page
// hands to window.adena.DoContract, what the local signers encode, and the
// amino JSON each one contributes to the sign bytes.

import { MsgCall, MsgCreateSession, MsgRevokeSession } from "@gnolang/gno-js-client";
import { PubKeySecp256k1 } from "@gnolang/tm2-js-client";
import { secp256k1 } from "@noble/curves/secp256k1.js";

import { fromBase64, toBase64 } from "./encoding.ts";
import { isAddress, pubKeyFromBase64 } from "./keys.ts";
import type { AdenaKey, AdenaMessage } from "./types.ts";

export const PUBKEY_SECP256K1 = "/tm.PubKeySecp256k1";
/** tm2 std.MaxSpendPeriod: 30 days. */
export const MAX_SPEND_PERIOD = 30 * 24 * 60 * 60;
/** tm2 std.MaxAllowPathsPerSession. */
export const MAX_ALLOW_PATHS = 8;

const PKG_PATH = /^gno\.land\/r\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/u;
// "" or comma-separated "<amount><denom>" (tm2 coin syntax); never [] (the node rejects it).
const COIN = String.raw`\d+[a-z/][a-z0-9_.:/-]{2,}`;
const COINS = new RegExp(`^(?:${COIN}(?:,${COIN})*)?$`, "u");

/** A session public key as Adena takes it: Any{type_url, value: base64(PubKeySecp256k1{key})}. */
export function adenaKey(pub: Uint8Array): AdenaKey {
  if (pub.length !== 33 || !secp256k1.utils.isValidPublicKey(pub, true)) {
    throw new RangeError("session key must be a 33-byte compressed secp256k1 public key");
  }
  return { type_url: PUBKEY_SECP256K1, value: toBase64(PubKeySecp256k1.encode({ key: pub }).finish()) };
}

export interface GrantParams {
  /** The master account: it signs the grant and stays the caller of every session call. */
  readonly master: string;
  /** The session key's 33-byte compressed public key. */
  readonly sessionPub: Uint8Array;
  /** The one realm the session may call: allow_paths = ["vm/exec:<worldPath>"]. */
  readonly worldPath: string;
  /** Gas fees, sends and storage deposits together, per period (ugnot, > 0). */
  readonly spendLimitUgnot: bigint;
  /** Seconds after which spending refills; 0 = never refills. At most 30 days. */
  readonly spendPeriodSec: number;
  /** Unix seconds, chain time. Never 0 (0 would mean the session never expires). */
  readonly expiresAt: number;
}

/** `/auth.m_create_session` scoped to one realm (§4.3). Throws RangeError on bad input. */
export function grantMessage(p: GrantParams): AdenaMessage {
  if (!isAddress(p.master)) throw new RangeError("master is not an address");
  if (!PKG_PATH.test(p.worldPath) || p.worldPath.length > 256) throw new RangeError("worldPath is not a realm path");
  if (p.spendLimitUgnot <= 0n) throw new RangeError("spend limit must be positive");
  if (!Number.isSafeInteger(p.spendPeriodSec) || p.spendPeriodSec < 0 || p.spendPeriodSec > MAX_SPEND_PERIOD) {
    throw new RangeError("spend period must be 0..2592000 seconds");
  }
  if (!Number.isSafeInteger(p.expiresAt) || p.expiresAt <= 0) throw new RangeError("expiresAt must be positive unix seconds");
  return {
    type: "/auth.m_create_session",
    value: {
      creator: p.master,
      session_key: adenaKey(p.sessionPub),
      expires_at: String(p.expiresAt),
      allow_paths: [`vm/exec:${p.worldPath}`],
      spend_limit: `${p.spendLimitUgnot.toString()}ugnot`,
      spend_period: String(p.spendPeriodSec),
    },
  };
}

/** `/auth.m_revoke_session` for one session key. */
export function revokeMessage(master: string, sessionPub: Uint8Array): AdenaMessage {
  if (!isAddress(master)) throw new RangeError("master is not an address");
  return { type: "/auth.m_revoke_session", value: { creator: master, session_key: adenaKey(sessionPub) } };
}

/** The account that must sign a message (caller or creator). */
export function signerOf(m: AdenaMessage): string {
  return m.type === "/vm.m_call" ? m.value.caller : m.value.creator;
}

function checkCall(m: Extract<AdenaMessage, { type: "/vm.m_call" }>): void {
  const v = m.value;
  if (!isAddress(v.caller)) throw new RangeError("caller is not an address");
  if (!PKG_PATH.test(v.pkg_path)) throw new RangeError("pkg_path is not a realm path");
  if (!COINS.test(v.send) || !COINS.test(v.max_deposit)) throw new RangeError('coin fields are "" or "<n><denom>"');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(v.func)) throw new RangeError("func is not an identifier");
}

function int64(s: string, what: string): bigint {
  if (!/^-?\d{1,19}$/u.test(s)) throw new RangeError(`${what} is not an integer`);
  return BigInt(s);
}

function keyBytes(k: AdenaKey): Uint8Array {
  // Typed as the literal, but it may come from plain JS.
  if ((k.type_url as string) !== PUBKEY_SECP256K1) throw new RangeError("only secp256k1 session keys are supported");
  return fromBase64(k.value);
}

/**
 * Proto-encode a message as a tx Any. Byte-identical to Adena's
 * `encodeMessageValue` (adena-module src/utils/messages.ts) for these
 * three types, and to gno-js-client's encoders.
 */
export function encodeMessage(m: AdenaMessage): { type_url: string; value: Uint8Array } {
  switch (m.type) {
    case "/vm.m_call": {
      checkCall(m);
      const v = m.value;
      const msg = MsgCall.create({
        caller: v.caller, send: v.send, max_deposit: v.max_deposit, pkg_path: v.pkg_path, func: v.func, args: [...v.args],
      });
      return { type_url: m.type, value: MsgCall.encode(msg).finish() };
    }
    case "/auth.m_create_session": {
      const v = m.value;
      const msg = MsgCreateSession.create({
        creator: v.creator,
        session_key: { type_url: v.session_key.type_url, value: keyBytes(v.session_key) },
        expires_at: int64(v.expires_at, "expires_at"),
        allow_paths: [...v.allow_paths],
        spend_limit: v.spend_limit,
        spend_period: int64(v.spend_period, "spend_period"),
      });
      return { type_url: m.type, value: MsgCreateSession.encode(msg).finish() };
    }
    case "/auth.m_revoke_session": {
      const v = m.value;
      const msg = MsgRevokeSession.create({
        creator: v.creator,
        session_key: { type_url: v.session_key.type_url, value: keyBytes(v.session_key) },
      });
      return { type_url: m.type, value: MsgRevokeSession.encode(msg).finish() };
    }
  }
}

/** The amino JSON of a public key inside a sign document: raw 33-byte key, base64. */
function aminoKey(k: AdenaKey): { "@type": string; value: string } {
  return { "@type": k.type_url, value: toBase64(pubKeyFromBase64(k.value)) };
}

/**
 * A message's amino JSON as it goes into the sign bytes. Equal (after
 * sorting) to gno-js-client 4.0.0 `decodeTxMessages`, without its Node
 * Buffer dependency; fields Go marks omitempty are dropped when empty.
 */
export function aminoMessage(m: AdenaMessage): Record<string, unknown> {
  switch (m.type) {
    case "/vm.m_call": {
      const v = m.value;
      const o: Record<string, unknown> = {
        "@type": m.type, caller: v.caller, send: v.send, max_deposit: v.max_deposit, pkg_path: v.pkg_path, func: v.func,
      };
      // gno-js-client omits an empty args list; the chain accepts that (verified with Leave()).
      if (v.args.length > 0) o["args"] = [...v.args];
      return o;
    }
    case "/auth.m_create_session": {
      const v = m.value;
      const o: Record<string, unknown> = {
        "@type": m.type, creator: v.creator, session_key: aminoKey(v.session_key),
        expires_at: int64(v.expires_at, "expires_at").toString(),
      };
      if (v.allow_paths.length > 0) o["allow_paths"] = [...v.allow_paths];
      if (v.spend_limit !== "") o["spend_limit"] = v.spend_limit;
      const period = int64(v.spend_period, "spend_period");
      if (period !== 0n) o["spend_period"] = period.toString();
      return o;
    }
    case "/auth.m_revoke_session":
      return { "@type": m.type, creator: m.value.creator, session_key: aminoKey(m.value.session_key) };
  }
}
