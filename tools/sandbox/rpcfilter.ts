// Which JSON-RPC requests the sandbox passes to its node. gnodev starts the
// node's RPC from tm2's test configuration, with the unsafe routes on
// (unsafe_flush_mempool, and profiler routes that write a file at a path the
// caller names), so nothing reaches it that is not on the lists below.
//
// Allowed: the methods the web client (packages/session-signer/src/rpc.ts,
// web/src/chain/rpc.ts) and gnokey (tm2/pkg/crypto/keys/client: query,
// maketx -broadcast, -simulate, and consensus_params, which gnokey reads to
// size its simulation) call, broadcast_tx_sync for Adena, and blockchain,
// block, block_results and health for block readers such as services/feed;
// each with named
// params of the expected types only. abci_query is limited to the query
// paths those clients use, at the latest height, without proofs. A
// transaction (broadcast, or .app/simulate) must decode, carry only the
// message types a player or builder sends, ask for at most maxTxGas gas,
// and deploy a package only under its signer's own address namespace: the
// sandbox has no r/sys/names, so without this anyone could deploy under
// gno.land/r/nym-warren001 or any other name.
//
// The request that goes on is rebuilt from the checked values (never the
// bytes the client sent), so duplicate keys or extra fields cannot carry
// anything past the check.

import { addressNamespace, isAddress } from "./address.ts";
import { DecodeError, decodeTx } from "./txdecode.ts";

export interface FilterOptions {
  /** most requests in one JSON-RPC batch */
  readonly maxBatch: number;
  /** most gas a transaction may ask for (gas_wanted) */
  readonly maxTxGas: bigint;
  /** most messages in one transaction */
  readonly maxMsgs: number;
  /** most code-running entries (see Verdict.heavy) in one JSON-RPC batch */
  readonly maxHeavyPerBatch: number;
}

export const DEFAULT_FILTER: FilterOptions = { maxBatch: 10, maxTxGas: 500_000_000n, maxMsgs: 10, maxHeavyPerBatch: 4 };

/** "read" costs the node a query; "write" runs a transaction (broadcast or simulate). */
export type Kind = "read" | "write";

/**
 * An allowed request: the body to send, the kind of each entry, and how many
 * entries run code on the node (vm/qeval, vm/qeval_json, vm/qrender and
 * .app/simulate, up to the node's query gas limit each; measured on this
 * node: a query that runs out of gas costs about half a second of one core,
 * and a batch's entries run one after another).
 */
export type Verdict =
  | { readonly ok: true; readonly body: string; readonly kinds: readonly Kind[]; readonly methods: readonly string[]; readonly heavy: number }
  | { readonly ok: false; readonly status: number; readonly code: number; readonly message: string; readonly id: string | number | null };

type Id = string | number | null;
type Param = string | number | boolean;

/** Why one value is refused, or "". */
type Check = (v: unknown, opts: FilterOptions) => string;

interface MethodSpec {
  readonly kind: Kind;
  /** param name -> check; a param not named here is refused */
  readonly params: Readonly<Record<string, Check>>;
  readonly required: readonly string[];
}

const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
const ADDR = "g1[02-9ac-hj-np-z]{38}";
const AUTH_ACCOUNT = new RegExp(`^auth/accounts/(${ADDR})(?:/sessions|/session/(${ADDR}))?$`, "u");
const BANK_BALANCE = new RegExp(`^bank/balances/(${ADDR})$`, "u");
const PARAMS = /^params\/[A-Za-z0-9_.:/-]{1,128}$/u;
const VM_QUERIES = new Set(["qrender", "qeval", "qeval_json", "qfile", "qfuncs", "qdoc", "qpaths", "qpkgmeta_json", "qstorage"]);
/** abci_query paths that run code on the node (and .app/simulate, which runs a transaction) */
const HEAVY_PATHS = new Set(["vm/qrender", "vm/qeval", "vm/qeval_json", ".app/simulate"]);

/** Message types a player, builder or wallet sends (vm, bank, auth sessions). */
export const ALLOWED_MSGS = new Set([
  "/vm.m_call", "/vm.m_run", "/vm.m_addpkg", "/bank.MsgSend",
  "/auth.m_create_session", "/auth.m_revoke_session", "/auth.m_revoke_all_sessions",
]);

const height: Check = (v) =>
  (typeof v === "string" && /^\d{1,19}$/u.test(v)) || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) ? "" : "height is not a number";

const latest: Check = (v) => (v === "0" || v === 0 ? "" : "only the latest height may be queried");

const noProof: Check = (v) => (v === false ? "" : "proofs are not served");

const b64: Check = (v) => (typeof v === "string" && v.length <= 4_000_000 && B64.test(v) ? "" : "not base64");

function fromB64(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, "base64"));
}

/** Why the sandbox refuses this transaction, or "". */
export function txProblem(bytes: Uint8Array, opts: FilterOptions): string {
  let tx;
  try {
    tx = decodeTx(bytes);
  } catch (e) {
    if (e instanceof DecodeError) return `the transaction does not decode (${e.message})`;
    throw e;
  }
  if (tx.msgs.length === 0) return "the transaction has no messages";
  if (tx.msgs.length > opts.maxMsgs) return `at most ${String(opts.maxMsgs)} messages a transaction here`;
  if (tx.gasWanted > opts.maxTxGas) return `at most ${opts.maxTxGas.toString()} gas a transaction here (this one asks for ${tx.gasWanted.toString()})`;
  for (const m of tx.msgs) {
    if (!ALLOWED_MSGS.has(m.typeUrl)) return `${m.typeUrl || "an untyped message"} is not accepted here`;
    if (m.typeUrl === "/vm.m_addpkg") {
      const ns = addressNamespace(m.pkgPath ?? "");
      if (ns === "" || ns !== m.creator) {
        return `on the sandbox a package goes under its deployer's address: gno.land/r/${m.creator && isAddress(m.creator) ? m.creator : "<your address>"}/..., not ${m.pkgPath ?? "?"}`;
      }
    }
  }
  return "";
}

const txParam: Check = (v, opts) => {
  const p = b64(v, opts);
  if (p !== "") return p;
  return txProblem(fromB64(v as string), opts);
};

const hash: Check = (v) => (typeof v === "string" && B64.test(v) && Buffer.from(v, "base64").length === 32 ? "" : "hash is not a base64 SHA-256");

/** Why the sandbox refuses an abci_query path (with its data), or "". */
export function abciProblem(path: string, data: string, opts: FilterOptions): string {
  if (path === "auth/gasprice") return "";
  if (AUTH_ACCOUNT.test(path) || BANK_BALANCE.test(path) || PARAMS.test(path)) return "";
  if (path === ".app/simulate") return txProblem(fromB64(data), opts);
  const vm = /^vm\/([a-z_]+)$/u.exec(path);
  if (vm?.[1] !== undefined && VM_QUERIES.has(vm[1])) return "";
  return `the query path ${JSON.stringify(path.slice(0, 64))} is not served here`;
}

const abciPath: Check = (v) => (typeof v === "string" && v.length <= 256 ? "" : "path is not a string");

const METHODS: Readonly<Record<string, MethodSpec>> = {
  health: { kind: "read", params: {}, required: [] },
  status: { kind: "read", params: { heightGte: height }, required: [] },
  abci_query: { kind: "read", params: { path: abciPath, data: b64, height: latest, prove: noProof }, required: ["path"] },
  tx: { kind: "read", params: { hash }, required: ["hash"] },
  // services/feed pages through heights with blockchain (the node returns at most 20 a call)
  blockchain: { kind: "read", params: { minHeight: height, maxHeight: height }, required: [] },
  block: { kind: "read", params: { height }, required: [] },
  block_results: { kind: "read", params: { height }, required: [] },
  consensus_params: { kind: "read", params: { height }, required: [] },
  broadcast_tx_sync: { kind: "write", params: { tx: txParam }, required: ["tx"] },
  broadcast_tx_commit: { kind: "write", params: { tx: txParam }, required: ["tx"] },
};

/** The methods the sandbox passes on, for its page and README. */
export const ALLOWED_METHODS: readonly string[] = Object.keys(METHODS);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function idOf(v: unknown): Id | undefined {
  if (v === null) return null;
  if (typeof v === "string" && v.length <= 64) return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  return undefined;
}

type One =
  | { readonly ok: true; readonly req: { jsonrpc: "2.0"; id: Id; method: string; params: Record<string, Param> }; readonly kind: Kind; readonly heavy: boolean }
  | { readonly ok: false; readonly status: number; readonly code: number; readonly message: string; readonly id: Id };

function checkOne(r: unknown, opts: FilterOptions): One {
  if (!isRecord(r)) return { ok: false, status: 400, code: -32600, message: "a request is a JSON object", id: null };
  const id = idOf(r["id"]);
  if (id === undefined) return { ok: false, status: 400, code: -32600, message: "id must be a short string or an integer", id: null };
  for (const k of Object.keys(r)) {
    if (k !== "jsonrpc" && k !== "id" && k !== "method" && k !== "params") return { ok: false, status: 400, code: -32600, message: `unexpected field ${JSON.stringify(k.slice(0, 32))}`, id };
  }
  if (r["jsonrpc"] !== "2.0") return { ok: false, status: 400, code: -32600, message: 'jsonrpc must be "2.0"', id };
  const method = r["method"];
  if (typeof method !== "string") return { ok: false, status: 400, code: -32600, message: "method must be a string", id };
  const spec = Object.hasOwn(METHODS, method) ? METHODS[method] : undefined;
  if (spec === undefined) {
    return { ok: false, status: 403, code: -32601, message: `${JSON.stringify(method.slice(0, 64))} is not served by this sandbox; it serves ${ALLOWED_METHODS.join(", ")}`, id };
  }
  const raw = r["params"] ?? {};
  if (!isRecord(raw)) return { ok: false, status: 400, code: -32602, message: "params must be an object of named values", id };
  const params: Record<string, Param> = {};
  for (const [k, v] of Object.entries(raw)) {
    const check = Object.hasOwn(spec.params, k) ? spec.params[k] : undefined;
    if (check === undefined) return { ok: false, status: 400, code: -32602, message: `${method} takes no param ${JSON.stringify(k.slice(0, 32))}`, id };
    if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") return { ok: false, status: 400, code: -32602, message: `${method}: ${k} has the wrong type`, id };
    const problem = check(v, opts);
    // a transaction the sandbox will not take is answered like a chain error, so wallets show why
    if (problem !== "") return { ok: false, status: k === "tx" ? 200 : 400, code: -32602, message: `${method}: ${problem}`, id };
    params[k] = v;
  }
  for (const k of spec.required) {
    if (!(k in params)) return { ok: false, status: 400, code: -32602, message: `${method} needs ${k}`, id };
  }
  if (method === "abci_query") {
    const problem = abciProblem(String(params["path"]), typeof params["data"] === "string" ? params["data"] : "", opts);
    if (problem !== "") return { ok: false, status: String(params["path"]) === ".app/simulate" ? 200 : 403, code: -32602, message: `abci_query: ${problem}`, id };
  }
  const kind: Kind = method === "abci_query" && params["path"] === ".app/simulate" ? "write" : spec.kind;
  const heavy = method === "abci_query" && HEAVY_PATHS.has(String(params["path"]));
  return { ok: true, req: { jsonrpc: "2.0", id, method, params }, kind, heavy };
}

/** The verdict on a POST body: what to send to the node, or why not. */
export function filterBody(body: string, opts: FilterOptions = DEFAULT_FILTER): Verdict {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, status: 400, code: -32700, message: "the body is not JSON", id: null };
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0 || parsed.length > opts.maxBatch) {
      return { ok: false, status: 400, code: -32600, message: `a batch holds 1 to ${String(opts.maxBatch)} requests`, id: null };
    }
    const reqs = [];
    const kinds: Kind[] = [];
    let heavy = 0;
    for (const r of parsed) {
      const one = checkOne(r, opts);
      // one refused request refuses the batch: nothing of it reaches the node
      if (!one.ok) return { ...one, id: null };
      reqs.push(one.req);
      kinds.push(one.kind);
      if (one.heavy) heavy++;
    }
    if (heavy > opts.maxHeavyPerBatch) {
      return { ok: false, status: 400, code: -32600, message: `a batch holds at most ${String(opts.maxHeavyPerBatch)} code-running queries (vm/qeval, vm/qeval_json, vm/qrender, .app/simulate)`, id: null };
    }
    return { ok: true, body: JSON.stringify(reqs), kinds, methods: reqs.map((r) => r.method), heavy };
  }
  const one = checkOne(parsed, opts);
  if (!one.ok) return one;
  return { ok: true, body: JSON.stringify(one.req), kinds: [one.kind], methods: [one.req.method], heavy: one.heavy ? 1 : 0 };
}

/** A JSON-RPC error body. */
export function errorBody(id: Id, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code, message, data: message } });
}
