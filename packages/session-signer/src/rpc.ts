// A small tm2 JSON-RPC client over fetch (docs/design-web.md §4.1, §4.6):
// the reads a signer needs, `.app/simulate`, `broadcast_tx_commit` and `tx`
// by hash. No Node APIs, no axios, no websocket. Reads retry on network
// errors; broadcasts never do (a resend could run a command twice).

import { ResponseDeliverTx, Tx } from "@gnolang/tm2-js-client";

import { fromBase64, normalizeTxHash, toBase64 } from "./encoding.ts";
import { WarrenTxError, mapChainError } from "./errors.ts";
import { DEFAULT_GAS_PRICE } from "./gas.ts";
import { decodeSimulatedEvents, errorValueText } from "./proto.ts";
import { depositOf, parseEvents, parseGnoResults, ResultParseError, ugnotOf } from "./result.ts";
import type { GasPrice, SessionInfo, Simulation, TxOutcome } from "./types.ts";

export interface ChainStatus {
  readonly chainId: string;
  readonly height: number;
  /** Latest block time, unix seconds (chain time: what expiries are judged by). */
  readonly time: number;
}

export interface AccountInfo {
  readonly address: string;
  readonly accountNumber: string;
  readonly sequence: string;
  /** The account's ugnot (auth/accounts carries only the gas denom). */
  readonly ugnot: bigint;
  /** Raw 33-byte public key, base64; null until the account has signed a tx. */
  readonly pubKeyB64: string | null;
}

export interface Rpc {
  /** ABCI query; ABCI errors throw a mapped WarrenTxError, `data` is empty when the node returns none. */
  abciQuery(path: string, data?: Uint8Array): Promise<{ data: Uint8Array; height: number }>;
  status(): Promise<ChainStatus>;
  /**
   * Runs a tx through `.app/simulate` (nothing is committed): gas, events,
   * deposits and each message's reply text (`returns`). A refusal throws a
   * mapped WarrenTxError whose `failedMsg` says which message failed.
   */
  simulate(txBytes: Uint8Array): Promise<Simulation>;
  /** `broadcast_tx_commit`. A refusal throws a mapped WarrenTxError (with `hash`/`height` if it landed). */
  broadcastCommit(txBytes: Uint8Array): Promise<TxOutcome>;
  /** A committed tx by hash (base64 or hex); null while unknown. A failed tx throws its mapped error. */
  txByHash(hash: string): Promise<TxOutcome | null>;
  /** auth/gasprice; the chain floor (1 ugnot per 1000 gas) when the node reports none. */
  gasPrice(): Promise<GasPrice>;
  account(address: string): Promise<AccountInfo | null>;
  session(master: string, session: string): Promise<SessionInfo | null>;
  sessions(master: string): Promise<SessionInfo[]>;
}

export interface RpcOptions {
  /** Per-request timeout for reads and simulations (default 10 s). */
  readonly timeoutMs?: number;
  /** Timeout of broadcast_tx_commit (default 30 s); on expiry the caller polls by hash. */
  readonly commitTimeoutMs?: number;
  /** Waits before each retry of a read after a network error (default 1, 2, 4 s). */
  readonly retryDelaysMs?: readonly number[];
  readonly fetch?: typeof fetch;
}

type Json = Record<string, unknown>;

const isRecord = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const rec = (v: unknown): Json => (isRecord(v) ? v : {});
const strOf = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const intOf = (v: unknown): number => {
  const s = strOf(v);
  return /^-?\d{1,15}$/u.test(s) ? Number(s) : 0;
};
const bigOf = (v: unknown): bigint | null => {
  const s = strOf(v);
  return /^\d{1,30}$/u.test(s) ? BigInt(s) : null;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

class NetworkFailure extends Error {
  readonly timedOut: boolean;
  constructor(timedOut: boolean, message: string) {
    super(message);
    this.timedOut = timedOut;
  }
}

function abciFailure(base: Json): WarrenTxError | null {
  const err = base["Error"];
  if (!isRecord(err)) return null;
  const type = strOf(err["@type"]);
  const value = strOf(err["value"]);
  const log = strOf(base["Log"]);
  return mapChainError(type, value !== "" && !log.includes(value) ? `${log}\n${value}` : log);
}

function returnsOf(dataB64: unknown): string[] {
  const s = strOf(dataB64);
  return s === "" ? [] : returnsOfBytes(fromBase64(s));
}

function returnsOfBytes(data: Uint8Array): string[] {
  if (data.length === 0) return [];
  try {
    return parseGnoResults(data);
  } catch (e) {
    // A call whose results are not strings still succeeded; its returns are just not text.
    if (e instanceof ResultParseError) return [];
    throw e;
  }
}

function feeOfTx(txBytes: Uint8Array): bigint | null {
  try {
    const fee = Tx.decode(txBytes).fee?.gas_fee;
    return fee === undefined ? null : ugnotOf(fee);
  } catch {
    return null;
  }
}

function outcomeOf(hash: string, height: number, result: Json, feeUgnot: bigint | null): TxOutcome {
  const base = rec(result["ResponseBase"]);
  const events = parseEvents(base["Events"]);
  return {
    hash, height, returns: returnsOf(base["Data"]), events,
    gasUsed: bigOf(result["GasUsed"]), gasWanted: bigOf(result["GasWanted"]), feeUgnot,
    depositUgnot: depositOf(events),
  };
}

function sessionOf(raw: unknown): SessionInfo | null {
  const top = rec(raw);
  const s = rec(top["BaseSessionAccount"]);
  const a = rec(s["BaseAccount"]);
  const address = strOf(a["address"]);
  if (address === "") return null;
  const paths = top["allow_paths"] ?? s["allow_paths"];
  const pub = strOf(rec(a["public_key"])["value"]);
  return {
    address,
    master: strOf(s["master_address"]),
    accountNumber: strOf(a["account_number"]) || "0",
    sequence: strOf(a["sequence"]) || "0",
    expiresAt: intOf(s["expires_at"]),
    spendLimit: ugnotOf(s["spend_limit"]),
    spendPeriod: intOf(s["spend_period"]),
    spendUsed: ugnotOf(s["spend_used"]),
    spendReset: intOf(s["spend_reset"]),
    allowPaths: Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string") : [],
    ...(pub !== "" ? { pubKeyB64: pub } : {}),
  };
}

const ADDR = /^[a-z0-9]{1,16}1[02-9ac-hj-np-z]{38}$/u;

function checkAddr(a: string): string {
  if (!ADDR.test(a)) throw new RangeError("not an address");
  return a;
}

/** A tm2 JSON-RPC client for `url` (HTTP POST, e.g. https://rpc.onyx.testnets.gno.land:443). */
export function createRpc(url: string, opts: RpcOptions = {}): Rpc {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const commitTimeoutMs = opts.commitTimeoutMs ?? 30_000;
  const retryDelays = opts.retryDelaysMs ?? [1000, 2000, 4000];
  const doFetch = opts.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  let nextId = 1;

  async function once(method: string, params: Json, ms: number): Promise<Json> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => { ctrl.abort(); }, ms);
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new NetworkFailure(ctrl.signal.aborted, e instanceof Error ? e.message : String(e));
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new NetworkFailure(false, `HTTP ${String(res.status)}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new NetworkFailure(false, "the node did not answer with JSON");
    }
    return rec(body);
  }

  async function call(method: string, params: Json, retry: boolean, ms = timeoutMs): Promise<Json> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(method, params, ms);
      } catch (e) {
        const delay = retryDelays[attempt];
        if (!(e instanceof NetworkFailure) || !retry || delay === undefined) {
          if (e instanceof NetworkFailure) {
            throw new WarrenTxError({
              code: e.timedOut ? "timeout" : "network", detail: e.message,
              message: e.timedOut ? "No answer from the chain; checking whether it landed…" : "Can't reach the network. Retrying…",
              action: "retry",
            });
          }
          throw e;
        }
        await sleep(delay);
      }
    }
  }

  function rpcError(body: Json): WarrenTxError {
    const err = rec(body["error"]);
    return new WarrenTxError({
      code: "unknown", message: "Something went wrong.",
      detail: `${strOf(err["message"])} ${strOf(err["data"])}`.trim().slice(0, 300),
    });
  }

  async function abciQuery(path: string, data: Uint8Array = new Uint8Array()): Promise<{ data: Uint8Array; height: number }> {
    const body = await call("abci_query", { path, data: toBase64(data) }, true);
    if (body["error"] !== undefined) throw rpcError(body);
    const response = rec(rec(body["result"])["response"]);
    const base = rec(response["ResponseBase"]);
    const failure = abciFailure(base);
    if (failure) throw failure;
    const d = strOf(base["Data"]);
    return { data: d === "" ? new Uint8Array() : fromBase64(d), height: intOf(response["Height"]) };
  }

  async function queryJson(path: string): Promise<unknown> {
    const { data } = await abciQuery(path);
    if (data.length === 0) return null;
    return JSON.parse(new TextDecoder().decode(data)) as unknown;
  }

  return {
    abciQuery,

    async status() {
      const body = await call("status", {}, true);
      if (body["error"] !== undefined) throw rpcError(body);
      const r = rec(body["result"]);
      const sync = rec(r["sync_info"]);
      const t = Date.parse(strOf(sync["latest_block_time"]));
      return {
        chainId: strOf(rec(r["node_info"])["network"]),
        height: intOf(sync["latest_block_height"]),
        time: Number.isNaN(t) ? Math.floor(Date.now() / 1000) : Math.floor(t / 1000),
      };
    },

    async simulate(txBytes) {
      const body = await call("abci_query", { path: ".app/simulate", data: toBase64(txBytes) }, true);
      if (body["error"] !== undefined) throw rpcError(body);
      const response = rec(rec(body["result"])["response"]);
      const failure = abciFailure(rec(response["ResponseBase"]));
      if (failure) throw failure;
      const value = strOf(response["Value"]);
      if (value === "") throw new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail: "empty simulate response" });
      const res = ResponseDeliverTx.decode(fromBase64(value));
      const rb = res.response_base;
      if (rb?.error) {
        const text = errorValueText(rb.error);
        throw mapChainError(rb.error.type_url, text !== "" && !rb.log.includes(text) ? `${rb.log}\n${text}` : rb.log);
      }
      const events = decodeSimulatedEvents(rb?.events ?? []);
      return { gasUsed: res.gas_used, events, depositUgnot: depositOf(events), returns: returnsOfBytes(rb?.data ?? new Uint8Array()) };
    },

    async broadcastCommit(txBytes) {
      const body = await call("broadcast_tx_commit", { tx: toBase64(txBytes) }, false, commitTimeoutMs);
      if (body["error"] !== undefined) {
        const e = rec(body["error"]);
        const text = `${strOf(e["message"])} ${strOf(e["data"])}`;
        // The node gave up waiting for the block, or already has this tx: it may still land.
        if (/timed out|already exists|in cache/iu.test(text)) {
          throw new WarrenTxError({ code: "timeout", message: "No answer from the chain; checking whether it landed…", detail: text.slice(0, 300), action: "retry" });
        }
        throw rpcError(body);
      }
      const r = rec(body["result"]);
      const check = abciFailure(rec(rec(r["check_tx"])["ResponseBase"]));
      if (check) throw check;
      const hash = strOf(r["hash"]);
      const height = intOf(r["height"]);
      const deliver = rec(r["deliver_tx"]);
      const failed = abciFailure(rec(deliver["ResponseBase"]));
      if (failed) throw failed.landed(hash, height);
      return outcomeOf(hash, height, deliver, feeOfTx(txBytes));
    },

    async txByHash(hash) {
      const body = await call("tx", { hash: normalizeTxHash(hash) }, true);
      if (body["error"] !== undefined) {
        const e = rec(body["error"]);
        if (/not find|not found/iu.test(`${strOf(e["message"])} ${strOf(e["data"])}`)) return null;
        throw rpcError(body);
      }
      const r = rec(body["result"]);
      const h = strOf(r["hash"]);
      const height = intOf(r["height"]);
      const result = rec(r["tx_result"]);
      const failed = abciFailure(rec(result["ResponseBase"]));
      if (failed) throw failed.landed(h, height);
      const txB64 = strOf(r["tx"]);
      return outcomeOf(h, height, result, txB64 === "" ? null : feeOfTx(fromBase64(txB64)));
    },

    async gasPrice() {
      const j = rec(await queryJson("auth/gasprice"));
      const gas = bigOf(j["gas"]);
      const m = /^(\d{1,30})ugnot$/u.exec(strOf(j["price"]));
      if (gas === null || gas <= 0n || m?.[1] === undefined) return DEFAULT_GAS_PRICE;
      const amount = BigInt(m[1]);
      // Never below the floor the docs and Onyx use.
      return amount * DEFAULT_GAS_PRICE.gas >= DEFAULT_GAS_PRICE.amount * gas ? { gas, amount } : DEFAULT_GAS_PRICE;
    },

    async account(address) {
      const j = await queryJson(`auth/accounts/${checkAddr(address)}`);
      if (!isRecord(j)) return null;
      const a = rec(j["BaseAccount"]);
      if (strOf(a["address"]) === "") return null;
      const pk = rec(a["public_key"]);
      const coins = strOf(a["coins"]).split(",").map((c) => ugnotOf(c.trim()));
      return {
        address: strOf(a["address"]),
        accountNumber: strOf(a["account_number"]) || "0",
        sequence: strOf(a["sequence"]) || "0",
        ugnot: coins.reduce((x, y) => x + y, 0n),
        pubKeyB64: strOf(pk["value"]) || null,
      };
    },

    async session(master, session) {
      try {
        return sessionOf(await queryJson(`auth/accounts/${checkAddr(master)}/session/${checkAddr(session)}`));
      } catch (e) {
        if (e instanceof WarrenTxError && e.code === "session-missing") return null;
        throw e;
      }
    },

    async sessions(master) {
      const j = await queryJson(`auth/accounts/${checkAddr(master)}/sessions`);
      if (!Array.isArray(j)) return [];
      return j.map(sessionOf).filter((s): s is SessionInfo => s !== null);
    },
  };
}
