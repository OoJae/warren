// vm/qeval_json for the world's read functions (docs/design-web.md §3.4):
// the result is {"results":[{"T":{…},"V":{"@type":"/gno.StringValue","value":"…"}}]}.

import { ReadError, type Rpc } from "./rpc.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The first result's string value; "" when the read returned an empty string. */
export function stringResult(bytes: Uint8Array): string {
  let j: unknown;
  try {
    j = JSON.parse(dec.decode(bytes));
  } catch {
    throw new ReadError("qeval_json returned invalid JSON", "", "", false);
  }
  const results = isRecord(j) ? j["results"] : undefined;
  const first: unknown = Array.isArray(results) ? results[0] : undefined;
  if (!isRecord(first)) throw new ReadError("qeval_json returned no result", "", "", false);
  const v = first["V"];
  if (v === null || v === undefined) return "";
  if (!isRecord(v) || typeof v["value"] !== "string") throw new ReadError("qeval_json result is not a string", "", "", false);
  return v["value"];
}

export interface QevalResult {
  readonly value: string;
  readonly height: number;
}

/** Evaluate `<worldPath>.<expr>`. expr must be built only from validated values. */
export async function qeval(rpc: Rpc, worldPath: string, expr: string): Promise<QevalResult> {
  const r = await rpc.abciQuery("vm/qeval_json", enc.encode(`${worldPath}.${expr}`));
  return { value: stringResult(r.data), height: r.height };
}
