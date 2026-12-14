// Messages in Adena's shape (docs/design-web.md §4.1, §4.3): what the page
// hands to window.adena.DoContract, what the local signers encode, and the
// amino JSON each one contributes to the sign bytes.

import { MsgAddPackage, MsgCall, MsgCreateSession, MsgRevokeSession } from "@gnolang/gno-js-client";
import { PubKeySecp256k1 } from "@gnolang/tm2-js-client";
import { secp256k1 } from "@noble/curves/secp256k1.js";

import { fromBase64, toBase64 } from "./encoding.ts";
import { isAddress, pubKeyFromBase64 } from "./keys.ts";
import type { AdenaKey, AdenaMessage, MemFileValue } from "./types.ts";

export const PUBKEY_SECP256K1 = "/tm.PubKeySecp256k1";
/** tm2 std.MaxSpendPeriod: 30 days. */
export const MAX_SPEND_PERIOD = 30 * 24 * 60 * 60;
/** tm2 std.MaxAllowPathsPerSession. */
export const MAX_ALLOW_PATHS = 8;

const PKG_PATH = /^gno\.land\/r\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/u;
const CODE_PATH = /^gno\.land\/[rp]\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/u;
const PKG_NAME = /^[a-z][a-z0-9_]*$/u;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/u;

/**
 * A C0 control other than tab, newline and carriage return. JSON.stringify
 * and Go write \b and \f differently, so a body holding one would sign bytes
 * the chain does not verify; source files have no use for them.
 */
function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return true;
  }
  return false;
}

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

/** Go's string order (by byte). File names are ASCII (FILE_NAME), where UTF-16 order is the same. */
const byName = (a: MemFileValue, b: MemFileValue): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * `/vm.m_addpkg`: deploy a package as `creator`. Throws RangeError on what the
 * chain would refuse, or on a body whose sign bytes JS and Go would write
 * differently. `send` is always "" (a parked package may not carry coins).
 *
 * The files go out sorted by name, whatever order they came in: the chain
 * refuses a package whose files are not (tm2 std.MemPackage.ValidateBasic),
 * gnokey sorts them itself, and Adena signs them as given. The caller's list
 * is not touched.
 */
export function addPackageMessage(
  creator: string, path: string, name: string, files: readonly MemFileValue[], maxDeposit: string,
): AdenaMessage {
  const m: AdenaMessage = {
    type: "/vm.m_addpkg",
    value: {
      creator, send: "", max_deposit: maxDeposit,
      package: { name, path, files: files.map((f) => ({ name: f.name, body: f.body })).sort(byName) },
    },
  };
  checkAddPackage(m);
  return m;
}

/** Messages the chain will only simulate with a real signature (gnolang/gno#6088). */
export function carriesCode(m: AdenaMessage): boolean {
  return m.type === "/vm.m_addpkg";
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

function checkAddPackage(m: Extract<AdenaMessage, { type: "/vm.m_addpkg" }>): void {
  const v = m.value;
  if (!isAddress(v.creator)) throw new RangeError("creator is not an address");
  if (v.send !== "") throw new RangeError("a package deploy sends no coins");
  if (v.max_deposit === "" || !COINS.test(v.max_deposit)) throw new RangeError('max_deposit is "<n><denom>"');
  const p = v.package;
  if (!CODE_PATH.test(p.path) || p.path.length > 256) throw new RangeError("path is not a package path");
  if (!PKG_NAME.test(p.name)) throw new RangeError("package name is not a lower-case identifier");
  if (p.files.length === 0) throw new RangeError("a package needs files");
  const seen = new Set<string>();
  let last: string | null = null;
  for (const f of p.files) {
    if (!FILE_NAME.test(f.name) || f.name.length > 256) throw new RangeError(`bad file name ${JSON.stringify(f.name)}`);
    if (seen.has(f.name)) throw new RangeError(`two files named ${f.name}`);
    seen.add(f.name);
    // A message built by hand (not by addPackageMessage) is refused here, before any signer or wallet sees it.
    if (last !== null && f.name < last) throw new RangeError(`package files must be sorted by name: ${f.name} comes after ${last}`);
    last = f.name;
    if (hasControl(f.body)) throw new RangeError(`${f.name} holds a control character`);
  }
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
 * four types, and to gno-js-client's encoders.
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
    case "/vm.m_addpkg": {
      checkAddPackage(m);
      const v = m.value;
      // No package type: Adena's createMemPackage sets none, and the keeper stamps it.
      const msg = MsgAddPackage.create({
        creator: v.creator, send: v.send, max_deposit: v.max_deposit,
        package: { name: v.package.name, path: v.package.path, files: v.package.files.map((f) => ({ name: f.name, body: f.body })) },
      });
      return { type_url: m.type, value: MsgAddPackage.encode(msg).finish() };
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
    case "/vm.m_addpkg": {
      const v = m.value;
      // Go: MemPackage's type and info are omitempty and unset; send and max_deposit are always written.
      return {
        "@type": m.type, creator: v.creator,
        package: { name: v.package.name, path: v.package.path, files: v.package.files.map((f) => ({ name: f.name, body: f.body })) },
        send: v.send, max_deposit: v.max_deposit,
      };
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
