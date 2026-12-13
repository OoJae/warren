// A minimal reader for the amino binary (protobuf-compatible) of a tm2
// std.Tx, enough for the messages the watchers read. The RPC's block method
// returns transactions in this form; the tx-indexer returns them decoded.
//
//   std.Tx       1: msgs (Any, repeated)  4: memo
//   Any          1: type_url  2: value
//   /vm.m_call   1: caller  2: send  3: max_deposit  4: pkg_path  5: func  6: args (repeated)
//   /vm.m_addpkg 1: creator  2: package (MemPackage: 1 name, 2 path)  3: send  4: max_deposit
//   /vm.m_run    1: caller  2: send  3: max_deposit  4: package
//   /bank.MsgSend 1: from_address  2: to_address  3: amount

import { createHash } from "node:crypto";
import type { Msg } from "./types.ts";

type Field = { readonly no: number; readonly wire: 0; readonly n: number } | { readonly no: number; readonly wire: 2; readonly bytes: Uint8Array };

const utf8 = new TextDecoder("utf-8", { fatal: false });

/** The fields of one protobuf message, in order. Fixed-width fields are skipped. */
export function fields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  const varint = (): number => {
    let n = 0;
    let mul = 1;
    for (let k = 0; k < 10; k++) {
      const b = buf[i++];
      if (b === undefined) throw new Error("proto: truncated varint");
      n += (b & 0x7f) * mul;
      if (b < 0x80) return n;
      mul *= 128;
    }
    throw new Error("proto: varint too long");
  };
  while (i < buf.length) {
    const key = varint();
    const no = Math.floor(key / 8);
    const wire = key % 8;
    switch (wire) {
      case 0:
        out.push({ no, wire, n: varint() });
        break;
      case 1:
        i += 8;
        break;
      case 2: {
        const len = varint();
        if (i + len > buf.length) throw new Error("proto: truncated field");
        out.push({ no, wire, bytes: buf.subarray(i, i + len) });
        i += len;
        break;
      }
      case 5:
        i += 4;
        break;
      default:
        throw new Error(`proto: unsupported wire type ${String(wire)}`);
    }
  }
  return out;
}

function str(f: Field | undefined): string {
  return f?.wire === 2 ? utf8.decode(f.bytes) : "";
}

function first(fs: readonly Field[], no: number): Field | undefined {
  return fs.find((f) => f.no === no);
}

/** Decode one message (an Any's type_url and value). */
export function decodeMsg(typeUrl: string, value: Uint8Array): Msg {
  const fs = fields(value);
  switch (typeUrl) {
    case "/vm.m_call":
      return {
        kind: "call",
        caller: str(first(fs, 1)),
        send: str(first(fs, 2)),
        maxDeposit: str(first(fs, 3)),
        pkgPath: str(first(fs, 4)),
        func: str(first(fs, 5)),
        args: fs.filter((f) => f.no === 6).map(str),
      };
    case "/vm.m_addpkg": {
      const pkg = first(fs, 2);
      const pfs = pkg?.wire === 2 ? fields(pkg.bytes) : [];
      return { kind: "addpkg", creator: str(first(fs, 1)), pkgPath: str(first(pfs, 2)), maxDeposit: str(first(fs, 4)) };
    }
    case "/vm.m_run":
      return { kind: "run", caller: str(first(fs, 1)) };
    case "/bank.MsgSend":
      return { kind: "send", from: str(first(fs, 1)), to: str(first(fs, 2)), amount: str(first(fs, 3)) };
    default:
      return { kind: "other", type: typeUrl };
  }
}

/** The messages of an amino-encoded std.Tx. */
export function decodeTx(bytes: Uint8Array): { msgs: Msg[]; memo: string } {
  const fs = fields(bytes);
  const msgs: Msg[] = [];
  for (const f of fs) {
    if (f.no !== 1 || f.wire !== 2) continue;
    const any = fields(f.bytes);
    const v = first(any, 2);
    msgs.push(decodeMsg(str(first(any, 1)), v?.wire === 2 ? v.bytes : new Uint8Array()));
  }
  return { msgs, memo: str(first(fs, 4)) };
}

/** A transaction's hash: base64 of the SHA-256 of its bytes. */
export function txHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("base64");
}
