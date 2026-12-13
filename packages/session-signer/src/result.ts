// Reading what the chain says back (docs/design-web.md §3.5): a MsgCall's
// return values (the Gno repr of each result, Go-quoted), its events (amino
// JSON), and the storage deposits a simulation reports as proto Anys.

import type { ChainEvent, GasPrice } from "./types.ts";

export class ResultParseError extends Error {
  override readonly name = "ResultParseError";
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

/** Decode standard base64 (RPC fields) to bytes. */
export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const SIMPLE_ESCAPES: Readonly<Record<string, number>> = {
  a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 0x5c, '"': 0x22, "'": 0x27,
};

function hexVal(c: number | undefined): number {
  if (c === undefined) return -1;
  if (c >= 0x30 && c <= 0x39) return c - 0x30;
  if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
  if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
  return -1;
}

function pushCodePoint(out: number[], cp: number): void {
  if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) cp = 0xfffd;
  if (cp < 0x80) out.push(cp);
  else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
  else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
}

/**
 * Parse a MsgCall's `ResponseBase.Data`: one `("…" string)` per result, each
 * followed by a newline (and a trailing blank line). Go escapes are undone
 * into bytes, then the bytes are decoded as UTF-8 (invalid sequences become
 * U+FFFD). A result that is not a string is an error: Warren only calls
 * functions that return strings or nothing.
 */
export function parseGnoResults(data: Uint8Array): string[] {
  const out: string[] = [];
  const n = data.length;
  let i = 0;
  while (i < n) {
    const c = data[i];
    if (c === 0x0a || c === 0x0d || c === 0x20 || c === 0x09) {
      i++;
      continue;
    }
    if (c !== 0x28) throw new ResultParseError(`unexpected byte ${String(c)} at ${String(i)}`);
    i++;
    if (data[i] !== 0x22) throw new ResultParseError("a result is not a string");
    i++;
    const bytes: number[] = [];
    for (;;) {
      const b = data[i];
      if (b === undefined) throw new ResultParseError("unterminated string");
      if (b === 0x22) {
        i++;
        break;
      }
      if (b !== 0x5c) {
        bytes.push(b);
        i++;
        continue;
      }
      const e = data[i + 1];
      if (e === undefined) throw new ResultParseError("dangling escape");
      const ch = String.fromCharCode(e);
      const simple = SIMPLE_ESCAPES[ch];
      if (simple !== undefined) {
        bytes.push(simple);
        i += 2;
      } else if (ch === "x") {
        const hi = hexVal(data[i + 2]), lo = hexVal(data[i + 3]);
        if (hi < 0 || lo < 0) throw new ResultParseError("bad \\x escape");
        bytes.push(hi * 16 + lo);
        i += 4;
      } else if (ch === "u" || ch === "U") {
        const len = ch === "u" ? 4 : 8;
        let cp = 0;
        for (let k = 0; k < len; k++) {
          const v = hexVal(data[i + 2 + k]);
          if (v < 0) throw new ResultParseError(`bad \\${ch} escape`);
          cp = cp * 16 + v;
        }
        pushCodePoint(bytes, cp);
        i += 2 + len;
      } else if (e >= 0x30 && e <= 0x37) {
        let v = 0;
        for (let k = 0; k < 3; k++) {
          const d = data[i + 1 + k];
          if (d === undefined || d < 0x30 || d > 0x37) throw new ResultParseError("bad octal escape");
          v = v * 8 + (d - 0x30);
        }
        if (v > 255) throw new ResultParseError("bad octal escape");
        bytes.push(v);
        i += 4;
      } else {
        throw new ResultParseError(`unknown escape \\${ch}`);
      }
    }
    const tail = " string)";
    for (let k = 0; k < tail.length; k++) {
      if (data[i + k] !== tail.charCodeAt(k)) throw new ResultParseError("a result is not a string");
    }
    i += tail.length;
    out.push(utf8.decode(new Uint8Array(bytes)));
  }
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  if (typeof v === "string" && /^-?\d{1,15}$/.test(v)) return Number(v);
  return null;
}

/** "8800ugnot" or {denom: "ugnot", amount: 8800 | "8800"} → ugnot (other denoms → 0). */
export function ugnotOf(coin: unknown): bigint {
  if (typeof coin === "string") {
    const m = /^(\d{1,30})ugnot$/.exec(coin);
    return m?.[1] !== undefined ? BigInt(m[1]) : 0n;
  }
  if (isRecord(coin) && coin["denom"] === "ugnot") {
    const a = coin["amount"];
    if (typeof a === "number" && Number.isSafeInteger(a) && a >= 0) return BigInt(a);
    if (typeof a === "string" && /^\d{1,30}$/.test(a)) return BigInt(a);
  }
  return 0n;
}

/**
 * Turn `ResponseBase.Events` (amino JSON, or the plain JSON gnodev logs) into
 * typed events. Unknown shapes are skipped. A world event is only *believed*
 * by callers when its pkgPath is the world's: rooms can emit events too.
 */
export function parseEvents(json: unknown): ChainEvent[] {
  if (!Array.isArray(json)) return [];
  const out: ChainEvent[] = [];
  for (const raw of json as unknown[]) {
    if (!isRecord(raw)) continue;
    const t = raw["@type"];
    const pkgPath = typeof raw["pkg_path"] === "string" ? raw["pkg_path"] : "";
    if (t === "/tm.StorageDepositEvent" || (t === undefined && "fee_delta" in raw)) {
      const bytes = toInt(raw["bytes_delta"]);
      if (bytes === null) continue;
      out.push({ kind: "deposit", bytes, ugnot: ugnotOf(raw["fee_delta"]), pkgPath });
    } else if (t === "/tm.StorageUnlockEvent" || (t === undefined && "fee_refund" in raw)) {
      const bytes = toInt(raw["bytes_delta"]);
      if (bytes === null) continue;
      out.push({
        kind: "refund", bytes: Math.abs(bytes), ugnot: ugnotOf(raw["fee_refund"]), pkgPath,
        withheld: raw["refund_withheld"] === true,
      });
    } else if ((t === "/tm.Event" || t === undefined) && typeof raw["type"] === "string") {
      const attrs: [string, string][] = [];
      const list = raw["attrs"];
      if (Array.isArray(list)) {
        for (const a of list as unknown[]) {
          if (isRecord(a) && typeof a["key"] === "string" && typeof a["value"] === "string") {
            attrs.push([a["key"], a["value"]]);
          }
        }
      }
      out.push({ kind: "world", type: raw["type"], attrs: Object.fromEntries(attrs), pkgPath });
    }
  }
  return out;
}

/** Total storage deposit locked by these events (refunds are not subtracted). */
export function depositOf(events: readonly ChainEvent[]): bigint {
  let sum = 0n;
  for (const e of events) if (e.kind === "deposit" && e.ugnot > 0n) sum += e.ugnot;
  return sum;
}

function readVarint(b: Uint8Array, at: number): [bigint, number] {
  let v = 0n, shift = 0n, i = at;
  for (;;) {
    const c = b[i];
    if (c === undefined || shift > 63n) throw new ResultParseError("bad varint");
    v |= BigInt(c & 0x7f) << shift;
    i++;
    if ((c & 0x80) === 0) return [v, i];
    shift += 7n;
  }
}

/**
 * A simulated StorageDepositEvent, proto-encoded: field 1 bytes_delta
 * (zigzag varint), 2 fee_delta ("<n>ugnot"), 3 pkg_path.
 */
export function decodeDepositEvent(bytes: Uint8Array): Extract<ChainEvent, { kind: "deposit" }> {
  let delta = 0, fee = "", pkgPath = "", i = 0;
  while (i < bytes.length) {
    const [key, next] = readVarint(bytes, i);
    i = next;
    const field = Number(key >> 3n), wire = Number(key & 7n);
    if (wire === 0) {
      const [v, after] = readVarint(bytes, i);
      i = after;
      if (field === 1) delta = Number((v >> 1n) ^ -(v & 1n));
    } else if (wire === 2) {
      const [len, after] = readVarint(bytes, i);
      const end = after + Number(len);
      if (end > bytes.length) throw new ResultParseError("truncated field");
      const s = utf8.decode(bytes.subarray(after, end));
      if (field === 2) fee = s;
      else if (field === 3) pkgPath = s;
      i = end;
    } else {
      throw new ResultParseError(`unsupported wire type ${String(wire)}`);
    }
  }
  return { kind: "deposit", bytes: delta, ugnot: ugnotOf(fee), pkgPath };
}

/** ugnot for `gasWanted` at `price`, rounded up. */
export function feeFor(gasWanted: bigint, price: GasPrice): bigint {
  if (price.gas <= 0n) throw new RangeError("gas price has no gas");
  return (gasWanted * price.amount + price.gas - 1n) / price.gas;
}
