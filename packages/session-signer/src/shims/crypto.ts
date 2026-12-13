// Browser stand-in for Node's `crypto` module, which tm2-js-client imports
// at load time for one function (`randomFillSync`, used only to make random
// wallets; this package never calls it). Alias `crypto` to this file in the
// bundler (Vite: resolve.alias) and define `global` as `globalThis`.

export function randomFillSync<T extends ArrayBufferView>(buf: T): T {
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  // getRandomValues fills at most 65536 bytes per call.
  for (let i = 0; i < bytes.length; i += 65536) globalThis.crypto.getRandomValues(bytes.subarray(i, i + 65536) as Uint8Array<ArrayBuffer>);
  return buf;
}

export default { randomFillSync };
