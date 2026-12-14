// Just enough of a tm2 transaction to decide whether the sandbox lets it
// through: its messages' types, the gas it asks for, and, for a package
// deploy, who deploys what path. tm2 encodes a transaction with amino, whose
// binary form is protobuf's: std.Tx is {1: repeated Any msgs, 2: Fee,
// 3: signatures, 4: memo}, Fee is {1: sint64 gas_wanted, 2: gas_fee},
// Any is {1: type_url, 2: value}, vm.MsgAddPackage is {1: creator,
// 2: MemPackage, ...} and MemPackage is {1: name, 2: path, ...} (gno v1.8.1;
// the same field numbers as @gnolang/tm2-js-client and gno-js-client, which
// the tests encode with). Signatures are not checked here: the chain does.

export class DecodeError extends Error {
  override readonly name = "DecodeError";
}

interface Field {
  readonly num: number;
  readonly wire: number;
  /** varint fields */
  readonly int: bigint;
  /** length-delimited fields */
  readonly bytes: Uint8Array;
}

/** The top-level fields of one protobuf message; throws DecodeError on anything malformed. */
function fields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let i = 0;
  const varint = (): bigint => {
    let v = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (i >= buf.length) throw new DecodeError("truncated varint");
      const b = buf[i++] ?? 0;
      v |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return v;
    }
    throw new DecodeError("varint too long");
  };
  while (i < buf.length) {
    const key = varint();
    const num = Number(key >> 3n);
    const wire = Number(key & 7n);
    if (num < 1) throw new DecodeError("bad field number");
    switch (wire) {
      case 0:
        out.push({ num, wire, int: varint(), bytes: new Uint8Array() });
        break;
      case 1:
        if (i + 8 > buf.length) throw new DecodeError("truncated fixed64");
        i += 8;
        break;
      case 2: {
        const len = varint();
        if (len > BigInt(buf.length - i)) throw new DecodeError("truncated bytes");
        const n = Number(len);
        out.push({ num, wire, int: 0n, bytes: buf.subarray(i, i + n) });
        i += n;
        break;
      }
      case 5:
        if (i + 4 > buf.length) throw new DecodeError("truncated fixed32");
        i += 4;
        break;
      default:
        throw new DecodeError(`unsupported wire type ${String(wire)}`);
    }
  }
  return out;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

function str(f: Field | undefined): string {
  if (f === undefined) return "";
  if (f.wire !== 2) throw new DecodeError(`field ${String(f.num)} is not a string`);
  try {
    return utf8.decode(f.bytes);
  } catch {
    throw new DecodeError(`field ${String(f.num)} is not UTF-8`);
  }
}

function one(fs: readonly Field[], num: number): Field | undefined {
  // protobuf: the last occurrence of a non-repeated field wins, as it does for the chain's decoder
  let last: Field | undefined;
  for (const f of fs) if (f.num === num) last = f;
  return last;
}

export interface DecodedMsg {
  readonly typeUrl: string;
  /** vm.m_addpkg: the deploying account */
  readonly creator?: string;
  /** vm.m_addpkg: the package path */
  readonly pkgPath?: string;
}

export interface DecodedTx {
  readonly msgs: readonly DecodedMsg[];
  readonly gasWanted: bigint;
}

/** The parts of a tm2 transaction the sandbox's filter reads. */
export function decodeTx(bytes: Uint8Array): DecodedTx {
  const top = fields(bytes);
  const msgs: DecodedMsg[] = [];
  for (const f of top) {
    if (f.num !== 1) continue;
    if (f.wire !== 2) throw new DecodeError("a message is not length-delimited");
    const any = fields(f.bytes);
    const typeUrl = str(one(any, 1));
    if (typeUrl === "/vm.m_addpkg") {
      const value = one(any, 2);
      const m = fields(value?.bytes ?? new Uint8Array());
      const pkg = fields(one(m, 2)?.bytes ?? new Uint8Array());
      msgs.push({ typeUrl, creator: str(one(m, 1)), pkgPath: str(one(pkg, 2)) });
    } else {
      msgs.push({ typeUrl });
    }
  }
  const feeField = one(top, 2);
  let gasWanted = 0n;
  if (feeField !== undefined) {
    if (feeField.wire !== 2) throw new DecodeError("the fee is not length-delimited");
    const gw = one(fields(feeField.bytes), 1);
    if (gw !== undefined) {
      if (gw.wire !== 0) throw new DecodeError("gas_wanted is not a varint");
      // sint64: zigzag
      gasWanted = (gw.int >> 1n) ^ -(gw.int & 1n);
    }
  }
  return { msgs, gasWanted };
}
