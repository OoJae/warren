// Chain and wallet failures in plain English (docs/design-web.md §4.7).
// `message` is always Warren's own words; chain text a room may control
// (panics) travels separately in `worldText`, for a client's world lane.
// Match on the error's @type first, then on its log; never on Adena's
// human message (match Adena on type + code).

import { MAX_DEPOSIT_UGNOT } from "./gas.ts";

export type TxErrorCode =
  | "world-refusal" | "room-panic" | "deposit-cap" | "out-of-gas"
  | "session-expired" | "session-missing" | "spend-limit" | "not-allowed" | "too-many-sessions"
  | "sequence" | "insufficient-funds" | "insufficient-fee"
  | "rejected" | "wallet-locked" | "wallet-busy" | "not-connected" | "unsupported"
  | "network" | "timeout" | "unconfirmed" | "price-spike" | "unknown";

/** What the UI should offer next to the message. */
export type TxErrorAction = "join" | "sign-master" | "renew" | "raise" | "faucet" | "reconnect" | "revoke-old" | "retry";

export interface TxErrorInit {
  readonly code: TxErrorCode;
  readonly message: string;
  readonly action?: TxErrorAction;
  /** Raw @type and the first 300 log characters, for a "details" disclosure. */
  readonly detail?: string;
  /** world-refusal: the world's own words (still untrusted text: rooms can panic too). */
  readonly worldText?: string;
  /** deposit-cap: what the command wanted to store. spend-limit: the limit, when the log names it. */
  readonly bytes?: number;
  readonly ugnot?: bigint;
  /** Set when the tx was included in a block and failed there: its fee was charged, its sequence used. */
  readonly hash?: string;
  readonly height?: number;
  /** unconfirmed: the hash of a tx that left this page and may still land (never resend it blindly). */
  readonly sentHash?: string;
  /** Which message of the tx failed, counted from 0 (the log's "msg:N,success:false"). */
  readonly failedMsg?: number;
}

export class WarrenTxError extends Error {
  override readonly name = "WarrenTxError";
  readonly code: TxErrorCode;
  readonly action: TxErrorAction | null;
  readonly detail: string;
  readonly worldText: string | null;
  readonly bytes: number | null;
  readonly ugnot: bigint | null;
  readonly hash: string | null;
  readonly height: number | null;
  readonly sentHash: string | null;
  /**
   * Which message of the tx failed, counted from 0, read from the whole log
   * before `detail` clips it; null when the tx failed before its messages ran
   * (the ante handler: fees, signatures, sessions) or the log does not say.
   */
  readonly failedMsg: number | null;

  constructor(init: TxErrorInit) {
    super(init.message);
    this.code = init.code;
    this.action = init.action ?? null;
    this.detail = init.detail ?? "";
    this.worldText = init.worldText ?? null;
    this.bytes = init.bytes ?? null;
    this.ugnot = init.ugnot ?? null;
    this.hash = init.hash ?? null;
    this.height = init.height ?? null;
    this.sentHash = init.sentHash ?? null;
    this.failedMsg = init.failedMsg ?? null;
  }

  /** The same error, marked as from a tx that landed in block `height` and failed there. */
  landed(hash: string, height: number): WarrenTxError {
    return new WarrenTxError({
      code: this.code, message: this.message, detail: this.detail, hash, height,
      ...(this.action ? { action: this.action } : {}),
      ...(this.worldText !== null ? { worldText: this.worldText } : {}),
      ...(this.bytes !== null ? { bytes: this.bytes } : {}),
      ...(this.ugnot !== null ? { ugnot: this.ugnot } : {}),
      ...(this.failedMsg !== null ? { failedMsg: this.failedMsg } : {}),
    });
  }
}

/**
 * Chain text shown to a person: line separators become spaces; C0/C1
 * controls, bidi overrides and invisible format characters are dropped
 * (the same set as the web client's sanitize, design-web §3.12).
 */
export function cleanChainText(s: string, max: number): string {
  const t = s
    .replace(/[\u2028\u2029]/gu, " ")
    // eslint-disable-next-line no-control-regex -- stripping controls is the point
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu, "")
    .trim();
  return clip(t, max);
}

const DEPOSIT_RE = /not enough deposit to cover the storage usage: requires (\d+)ugnot for (\d+) bytes/;
const ROOM_RULE_RE = /^room ([a-z0-9-]{1,24}): (.*)$/;
/** The realm that runs the world: only its own panics are the world's words. */
export const WORLD_REALM = "gno.land/r/nym-warren001/world/v1";
const PANIC = "VM panic: ";
const TRACE = "\nStacktrace:\npanic: ";
/** One frame of a Gno stack trace: "<func> at <pkg path>/<file>.gno:<line>". */
const FRAME_RE = /^\S.* at (gno\.land\/[^\s]+)\/[^/\s]+\.gno:\d+$/u;

/**
 * Who panicked, read from the VM's trace. tm2 logs a panic as
 * "VM panic: M\nStacktrace:\npanic: M\n<frame>\n<frame>…", innermost frame
 * first. A room controls M (newlines and fake frames included) but not the
 * frames after it, so: M must be repeated exactly, the trace separator must
 * occur once (a second one means M forges a trace), and the first frame in a
 * realm (r/, past any pure p/ packages either side may call) must be the
 * world's. Anything else is a room's (or unknown) panic, never the world's.
 */
export function panicOf(log: string): { readonly text: string; readonly world: boolean } | null {
  const at = log.indexOf(PANIC);
  if (at < 0) return null;
  const s = log.slice(at + PANIC.length);
  const firstLine = s.split("\n", 1)[0] ?? "";
  const sep = s.indexOf(TRACE);
  if (sep < 0 || s.indexOf(TRACE, sep + 1) >= 0 || log.indexOf(PANIC, at + 1) >= 0) return { text: firstLine, world: false };
  const m = s.slice(0, sep);
  const after = s.slice(sep + TRACE.length);
  if (!after.startsWith(`${m}\n`)) return { text: firstLine, world: false };
  for (const line of after.slice(m.length + 1).split("\n")) {
    const pkg = FRAME_RE.exec(line)?.[1];
    if (pkg === undefined) break;
    if (pkg.startsWith("gno.land/p/")) continue;
    return { text: m, world: pkg === WORLD_REALM };
  }
  return { text: m, world: false };
}

/** Format ugnot as GNOT with up to 4 decimals, trailing zeros trimmed: 340000n → "0.34". */
export function gnot(ugnot: bigint): string {
  const neg = ugnot < 0n;
  const v = neg ? -ugnot : ugnot;
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").slice(0, 4).replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

function clip(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

/**
 * A failed tx's log names each message it ran, in order, one per line:
 * "msg:0,success:true,log:…\nmsg:1,success:true,…\nmsg:N,success:false,log:<the error>"
 * (tm2 baseapp.runMsgs, captured on gnodev v1.8.1). Only an entry that
 * starts a line and carries the next expected number counts, so a room's
 * panic text, which follows the real failing entry, cannot move the answer.
 * Null when no message ran (the ante handler refused the tx).
 */
export function failedMessageOf(log: string): number | null {
  let want = 0;
  for (const m of log.matchAll(/(?:^|\n)msg:(\d{1,6}),success:(true|false),log:/gu)) {
    if (Number(m[1]) !== want) continue;
    if (m[2] === "false") return want;
    want++;
  }
  return null;
}

/** Map a chain failure (`ResponseBase.Error` @type and `Log`) to a WarrenTxError. */
export function mapChainError(type: string | null | undefined, log: string): WarrenTxError {
  const e = mapFailure(type, log);
  const at = failedMessageOf(log);
  if (at === null) return e;
  return new WarrenTxError({
    code: e.code, message: e.message, detail: e.detail, failedMsg: at,
    ...(e.action ? { action: e.action } : {}),
    ...(e.worldText !== null ? { worldText: e.worldText } : {}),
    ...(e.bytes !== null ? { bytes: e.bytes } : {}),
    ...(e.ugnot !== null ? { ugnot: e.ugnot } : {}),
  });
}

function mapFailure(type: string | null | undefined, log: string): WarrenTxError {
  const t = type ?? "";
  const detail = clip(`${t} ${log}`.trim(), 300);
  const has = (s: string): boolean => log.includes(s);
  switch (t) {
    case "/std.OutOfGasError":
      return new WarrenTxError({ code: "out-of-gas", message: "The world ran out of gas answering that. Try again.", action: "retry", detail });
    case "/std.SessionExpiredError":
      return new WarrenTxError({ code: "session-expired", message: "Your play session expired.", action: "renew", detail });
    case "/std.SessionNotFoundError":
      return new WarrenTxError({ code: "session-missing", message: "This session was revoked or doesn't exist on this network.", action: "renew", detail });
    case "/std.UnauthorizedError":
      if (has("unknown session")) {
        return new WarrenTxError({ code: "session-missing", message: "This session was revoked or doesn't exist on this network.", action: "renew", detail });
      }
      // A stale sequence (or account number) changes the sign bytes, so tm2
      // reports it as a failed signature, not as InvalidSequenceError.
      if (has("signature verification failed")) {
        return new WarrenTxError({ code: "sequence", message: "Out of step with the chain. Reload to resync.", detail });
      }
      // m_create_session with expires_at at or before the block time.
      if (has("session already expired")) {
        return new WarrenTxError({ code: "session-expired", message: "That session would expire before it starts. Check this device's clock and try again.", action: "renew", detail });
      }
      break;
    case "/std.UnknownAddressError":
      if (has("does not exist") || has("account not found")) {
        return new WarrenTxError({ code: "insufficient-funds", message: "Your account has no GNOT yet.", action: "faucet", detail });
      }
      break;
    case "/std.SessionNotAllowedError":
      if (has("spend limit")) {
        const limit = /limit=(\d{1,30})ugnot/u.exec(log)?.[1];
        return new WarrenTxError({
          code: "spend-limit", action: "raise", detail,
          message: limit !== undefined ? `Today's allowance is used up (${gnot(BigInt(limit))} GNOT).` : "Today's allowance is used up.",
          ...(limit !== undefined ? { ugnot: BigInt(limit) } : {}),
        });
      }
      if (has("not permitted by session AllowPaths")) {
        return new WarrenTxError({ code: "not-allowed", message: "Your session only works for the Warren world.", action: "sign-master", detail });
      }
      break;
    case "/std.SessionLimitError":
      return new WarrenTxError({ code: "too-many-sessions", message: "Your account holds too many sessions. Revoke this world's old ones to make room.", action: "revoke-old", detail });
    case "/std.InvalidSequenceError":
      return new WarrenTxError({ code: "sequence", message: "Out of step with the chain. Reload to resync.", detail });
    case "/std.InsufficientFundsError":
    case "/std.InsufficientCoinsError":
      return new WarrenTxError({ code: "insufficient-funds", message: "Your account is out of GNOT.", action: "faucet", detail });
    case "/std.InsufficientFeeError":
      return new WarrenTxError({ code: "insufficient-fee", message: "The fee was too low for the chain. Retrying with its current price.", action: "retry", detail });
    default:
      break;
  }
  // Whatever a room's code panics with lands in the log after "VM panic: ",
  // so the VM's own storage-deposit failures (no panic, a fixed prefix) are
  // read only from a log without one: a room cannot fake them.
  const panic = panicOf(log);
  const storage = panic === null && has("storage deposit processing encountered");
  // A storage deposit the session's allowance cannot cover fails inside the
  // VM's deposit lock, reported as an /abci.StringError, not as
  // SessionNotAllowedError (captured on gnodev v1.8.1).
  if (storage && has("unable to lock deposit") && has("session not allowed")) {
    return new WarrenTxError({
      code: "spend-limit", action: "raise", detail,
      message: "Today's allowance can't cover what this command would store.",
    });
  }
  const dep = storage ? DEPOSIT_RE.exec(log) : null;
  if (dep?.[1] !== undefined && dep[2] !== undefined) {
    const ugnot = BigInt(dep[1]);
    const bytes = Number(dep[2]);
    return new WarrenTxError({
      code: "deposit-cap", detail, bytes, ugnot,
      message: `That command wanted to store ${String(bytes)} bytes (${gnot(ugnot)} GNOT deposit), over the ${gnot(MAX_DEPOSIT_UGNOT)} GNOT cap Warren sets to protect you. Nothing happened.`,
    });
  }
  if (panic === null) return new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail });
  // The world's own refusals: its panics start "warren: " (and only its own
  // count, by the trace). Their words are the world's; a client shows them
  // in the world's lane all the same.
  if (panic.world && panic.text.startsWith("warren: ")) {
    const text = cleanChainText(panic.text.slice("warren: ".length), 280);
    const rule = ROOM_RULE_RE.exec(text);
    if (rule?.[1] !== undefined && rule[2] !== undefined) {
      return new WarrenTxError({
        code: "world-refusal", detail, worldText: text,
        message: `The room ${rule[1]} broke the world's rules (${clip(rule[2], 140)}), so nothing happened.`,
      });
    }
    const action: TxErrorAction | undefined =
      text === "join first" ? "join"
        : text.startsWith("a session key cannot do this") ? "sign-master"
          : undefined;
    return new WarrenTxError({ code: "world-refusal", message: clip(text, 280), worldText: text, detail, ...(action ? { action } : {}) });
  }
  // Anyone else's panic: a room's code (or a library it called). Its words
  // are its own and are never offered as Warren's or the world's.
  const text = cleanChainText(panic.text, 280);
  return new WarrenTxError({
    code: "room-panic", detail, worldText: text,
    message: "This room's code failed, so nothing happened.",
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// tm2-js-client's TM2Error messages, by @type. Adena reports a refused tx as
// TRANSACTION_FAILED with data.error = String(err) and data.log = the chain's
// log (approve-transaction-main). In v1.23.0 the text is the type's message
// ("Error: session expired error"); in v1.24.0 it is the type itself
// ("Error: broadcast_tx_sync failed: /std.SessionExpiredError",
// common/provider/gno/gno-provider.ts sendTransactionSync).
const TM2_MESSAGES: Readonly<Record<string, string>> = {
  "internal error": "/std.InternalError",
  "tx decode error": "/std.TxDecodeError",
  "invalid sequence error": "/std.InvalidSequenceError",
  "unauthorized error": "/std.UnauthorizedError",
  "insufficient funds error": "/std.InsufficientFundsError",
  "unknown address error": "/std.UnknownAddressError",
  "insufficient coins error": "/std.InsufficientCoinsError",
  "out of gas error": "/std.OutOfGasError",
  "insufficient fee error": "/std.InsufficientFeeError",
  "session expired error": "/std.SessionExpiredError",
  "session not found error": "/std.SessionNotFoundError",
  "session limit error": "/std.SessionLimitError",
  "session not allowed error": "/std.SessionNotAllowedError",
};

/** The chain @type behind a TM2Error's text, or the text itself if it is already a type. */
function tm2TypeOf(s: string): string {
  const msg = s.replace(/^\w*Error: /u, "").trim();
  const named = /^(?:unknown error|broadcast_tx_sync failed): (\/\S+)$/u.exec(msg)?.[1];
  if (named !== undefined) return named;
  return TM2_MESSAGES[msg] ?? msg;
}

/** Map an Adena response that did not succeed (it resolves, never throws). */
export function mapAdenaFailure(resp: unknown): WarrenTxError {
  const r = isRecord(resp) ? resp : {};
  const type = typeof r["type"] === "string" ? r["type"] : "";
  const code = typeof r["code"] === "number" ? r["code"] : -1;
  const detail = clip(`${type} ${String(code)}`, 300);
  switch (type) {
    case "TRANSACTION_REJECTED":
      return new WarrenTxError({ code: "rejected", message: "You declined in Adena.", detail });
    case "WALLET_LOCKED":
      return new WarrenTxError({ code: "wallet-locked", message: "Unlock Adena and try again.", detail });
    case "UNRESOLVED_TRANSACTION_EXISTS":
      return new WarrenTxError({ code: "wallet-busy", message: "Adena has another request open.", detail });
    case "NOT_CONNECTED":
      return new WarrenTxError({ code: "not-connected", message: "Adena is not connected to Warren.", action: "reconnect", detail });
    case "ACCOUNT_MISMATCH":
    case "NO_ACCOUNT":
      return new WarrenTxError({ code: "not-connected", message: "Adena's selected account isn't the one playing here. Switch back or reconnect.", action: "reconnect", detail });
    case "UNSUPPORTED_TYPE":
    case "INVALID_FORMAT":
      return new WarrenTxError({ code: "unsupported", message: "Adena can't make sessions here; falling back to one approval per command.", detail });
    case "NETWORK_TIMEOUT":
      // Adena may have broadcast before its wait gave up: never "not sent".
      return new WarrenTxError({ code: "unconfirmed", message: "Adena got no answer from the chain. It may still land: check before trying again.", detail });
    case "TRANSACTION_FAILED": {
      const data = isRecord(r["data"]) ? r["data"] : {};
      const err = data["error"];
      const errType = isRecord(err)
        ? (typeof err["@type"] === "string" ? err["@type"] : typeof err["typeUrl"] === "string" ? err["typeUrl"] : null)
        : typeof err === "string" ? tm2TypeOf(err) : null;
      const log = typeof data["log"] === "string" ? data["log"] : "";
      const e = mapChainError(errType, log);
      // Refused at CheckTx: nothing ran and no fee was taken. Adena does not retry, and neither does Warren.
      if (e.code === "insufficient-fee") {
        return new WarrenTxError({ code: "insufficient-fee", message: "The fee Adena signed was under the chain's price, so nothing happened. Try again.", action: "retry", detail: e.detail });
      }
      return e;
    }
    default:
      return new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail });
  }
}
