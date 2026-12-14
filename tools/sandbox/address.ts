// gno.land addresses: bech32 with the "g" prefix and a 20-byte payload,
// so always "g1" and 38 more characters. The checksum is verified (BIP 173),
// so that a mistyped address is refused instead of funded.

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const SHAPE = /^g1[02-9ac-hj-np-z]{38}$/u;

function polymod(values: readonly number[]): number {
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if (((top >>> i) & 1) === 1) chk ^= gen[i] ?? 0;
  }
  return chk;
}

/** True for a well-formed gno.land address with a valid checksum. */
export function isAddress(s: string): boolean {
  if (!SHAPE.test(s)) return false;
  const data: number[] = [];
  for (let i = 2; i < s.length; i++) data.push(CHARSET.indexOf(s.charAt(i)));
  // the human-readable part "g", expanded
  const hrp = [0x67 >>> 5, 0, 0x67 & 31];
  return polymod([...hrp, ...data]) === 1;
}

/** The address a gno.land/r/<ns>/... or gno.land/p/<ns>/... path's namespace names, or "" when it is not an address. */
export function addressNamespace(pkgPath: string): string {
  const m = /^gno\.land\/[rp]\/([^/]+)\//u.exec(pkgPath);
  const ns = m?.[1] ?? "";
  return isAddress(ns) ? ns : "";
}
