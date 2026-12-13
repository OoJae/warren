// Amino-binary (protobuf wire format) readers for what `.app/simulate`
// returns as Anys: events and error values. Amino numbers fields in
// declaration order, so GnoEvent is {1 type, 2 attrs{1 key, 2 value},
// 3 pkg_path} and StorageUnlockEvent {1 bytes_delta (zigzag), 2 fee_refund,
// 3 pkg_path, 4 refund_withheld}.

import { decodeDepositEvent, depositOf, ugnotOf } from "./result.ts";
import { utf8 } from "./encoding.ts";
import type { ChainEvent } from "./types.ts";

type Field = { readonly n: number; readonly int: bigint | null; readonly bytes: Uint8Array | null };

function fields(b: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  const varint = (): bigint => {
    let v = 0n;
    for (let shift = 0n; ; shift += 7n) {
      const c = b[i++];
      if (c === undefined || shift > 63n) throw new RangeError("truncated varint");
      v |= BigInt(c & 0x7f) << shift;
      if ((c & 0x80) === 0) return v;
    }
  };
  while (i < b.length) {
    const key = varint();
    const n = Number(key >> 3n), wire = Number(key & 7n);
    if (wire === 0) out.push({ n, int: varint(), bytes: null });
    else if (wire === 2) {
      const len = Number(varint());
      if (i + len > b.length) throw new RangeError("truncated field");
      out.push({ n, int: null, bytes: b.subarray(i, i + len) });
      i += len;
    } else if (wire === 1) i += 8;
    else if (wire === 5) i += 4;
    else throw new RangeError(`unsupported wire type ${String(wire)}`);
  }
  return out;
}

const zigzag = (v: bigint): bigint => (v >> 1n) ^ -(v & 1n);
const str = (f: Field | undefined): string => (f?.bytes ? utf8(f.bytes) : "");

function gnoEvent(b: Uint8Array): ChainEvent {
  const fs = fields(b);
  const attrs: [string, string][] = [];
  for (const f of fs) {
    if (f.n !== 2 || !f.bytes) continue;
    const kv = fields(f.bytes);
    attrs.push([str(kv.find((x) => x.n === 1)), str(kv.find((x) => x.n === 2))]);
  }
  return {
    kind: "world",
    type: str(fs.find((f) => f.n === 1)),
    attrs: Object.fromEntries(attrs),
    pkgPath: str(fs.find((f) => f.n === 3)),
  };
}

function unlockEvent(b: Uint8Array): ChainEvent {
  const fs = fields(b);
  const delta = fs.find((f) => f.n === 1)?.int;
  const bytes = delta === undefined || delta === null ? 0 : Number(zigzag(delta));
  return {
    kind: "refund",
    bytes: Math.abs(bytes),
    ugnot: ugnotOf(str(fs.find((f) => f.n === 2))),
    pkgPath: str(fs.find((f) => f.n === 3)),
    withheld: (fs.find((f) => f.n === 4)?.int ?? 0n) !== 0n,
  };
}

/** Events of a simulated tx (proto Anys) as ChainEvents; unknown types are skipped. */
export function decodeSimulatedEvents(anys: readonly { type_url: string; value: Uint8Array }[]): ChainEvent[] {
  const out: ChainEvent[] = [];
  for (const a of anys) {
    if (a.type_url === "/tm.Event") out.push(gnoEvent(a.value));
    else if (a.type_url === "/tm.StorageDepositEvent") out.push(decodeDepositEvent(a.value));
    else if (a.type_url === "/tm.StorageUnlockEvent") out.push(unlockEvent(a.value));
  }
  return out;
}

/** The message of an `/abci.StringError` Any (field 1), or "" for other error types. */
export function errorValueText(err: { type_url: string; value: Uint8Array } | undefined): string {
  if (err?.type_url !== "/abci.StringError" || err.value.length === 0) return "";
  try {
    return str(fields(err.value).find((f) => f.n === 1));
  } catch {
    return "";
  }
}

export { depositOf };
