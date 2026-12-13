// Shared test helpers: recorded gnodev exchanges, a replaying fetch, a
// scriptable Rpc, and a decoder for signed transactions.

import { readFileSync } from "node:fs";

import { MsgCall } from "@gnolang/gno-js-client";
import { PubKeySecp256k1, Tx } from "@gnolang/tm2-js-client";
import { secp256k1 } from "@noble/curves/secp256k1.js";

import { createRpc, signBytes, type Rpc, type RpcOptions, type SignerAccount, type UnsignedTx } from "../src/index.ts";
import type { AdenaMessage, SessionInfo, Simulation, TxOutcome } from "../src/types.ts";

export interface Exchange {
  readonly request: { readonly method: string; readonly params: Readonly<Record<string, unknown>> };
  readonly response: unknown;
}

interface FixtureFile {
  readonly exchanges: Readonly<Record<string, readonly Exchange[]>>;
  readonly broadcasts: Readonly<Record<string, unknown>>;
}

export const fixtures = JSON.parse(
  readFileSync(new URL("./fixtures/gnodev-rpc.json", import.meta.url), "utf8"),
) as FixtureFile;

export const MASTER = "g1verscrgkazd6y3cmw60l5hyvq2tcau2gwyugz0";
export const SESSION = "g1y9xth4el2mqlejsw34nlsztzteephqqdxghcp4";
export const WORLD = "gno.land/r/nym-warren001/world/v1";

export function exchanges(label: string): readonly Exchange[] {
  const x = fixtures.exchanges[label];
  if (!x) throw new Error(`no fixture ${label}`);
  return x;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Addresses in ABCI paths are masked: replays run with fresh keys.
const pathOf = (p: Readonly<Record<string, unknown>>): string =>
  (typeof p["path"] === "string" ? p["path"].replace(/g1[02-9ac-hj-np-z]{38}/gu, "g1*") : "");

/**
 * A fetch that answers with recorded responses. Each request must match the
 * next recorded one by method and ABCI path (bodies differ: keys are fresh).
 */
export function replayFetch(recorded: readonly Exchange[]): typeof fetch & { readonly sent: { method: string; params: Record<string, unknown> }[] } {
  const queue = [...recorded];
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const f = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "null") as { method: string; params: Record<string, unknown> };
    sent.push(body);
    const next = queue.shift();
    if (!next) return Promise.reject(new Error(`unexpected request ${body.method} ${pathOf(body.params)}`));
    if (next.request.method !== body.method || pathOf(next.request.params) !== pathOf(body.params)) {
      return Promise.reject(new Error(`expected ${next.request.method} ${pathOf(next.request.params)}, got ${body.method} ${pathOf(body.params)}`));
    }
    return Promise.resolve(jsonResponse(next.response));
  };
  return Object.assign(f, { sent });
}

/** An Rpc over recorded exchanges (no retries). */
export function replayRpc(recorded: readonly Exchange[], opts: RpcOptions = {}): Rpc & { readonly sent: { method: string; params: Record<string, unknown> }[] } {
  const f = replayFetch(recorded);
  return Object.assign(createRpc("http://127.0.0.1:1", { retryDelaysMs: [], ...opts, fetch: f }), { sent: f.sent });
}

/** An Rpc whose every method fails unless overridden. */
export function fakeRpc(over: Partial<Rpc>): Rpc {
  const no = (name: string) => (): Promise<never> => Promise.reject(new Error(`unexpected ${name}`));
  return {
    abciQuery: no("abciQuery"), status: no("status"), simulate: no("simulate"), broadcastCommit: no("broadcastCommit"),
    txByHash: no("txByHash"), gasPrice: no("gasPrice"), account: no("account"), session: no("session"), sessions: no("sessions"),
    ...over,
  };
}

export function session(over: Partial<SessionInfo> = {}): SessionInfo {
  return {
    address: SESSION, master: MASTER, accountNumber: "61", sequence: "0", expiresAt: 4_000_000_000,
    spendLimit: 5_000_000n, spendPeriod: 86_400, spendUsed: 0n, spendReset: 0, allowPaths: [`vm/exec:${WORLD}`],
    ...over,
  };
}

export function outcome(over: Partial<TxOutcome> = {}): TxOutcome {
  return {
    hash: "ApT1g9Qbnw0Ce7vXa2W0hWBo4jJ1bKbtm5KnCwlA6cM=", height: 10, returns: ["ok"], events: [],
    gasUsed: 1_000_000n, gasWanted: 2_000_000n, feeUgnot: 2_000n, depositUgnot: 0n, ...over,
  };
}

export const sim = (gasUsed: bigint, depositUgnot = 0n): Simulation => ({ gasUsed, events: [], depositUgnot });

export interface DecodedTx {
  readonly gasWanted: bigint;
  readonly gasFee: string;
  readonly memo: string;
  readonly calls: MsgCall[];
  readonly typeUrls: string[];
  readonly pub: Uint8Array;
  readonly signature: Uint8Array;
  readonly sessionAddr: string;
}

/** Decode a signed tx (one signature). */
export function decodeTx(bytes: Uint8Array): DecodedTx {
  const tx = Tx.decode(bytes);
  const sig = tx.signatures[0];
  if (!tx.fee || !sig?.pub_key) throw new Error("not a signed tx");
  return {
    gasWanted: tx.fee.gas_wanted,
    gasFee: tx.fee.gas_fee,
    memo: tx.memo,
    typeUrls: tx.messages.map((m) => m.type_url),
    calls: tx.messages.filter((m) => m.type_url === "/vm.m_call").map((m) => MsgCall.decode(m.value)),
    pub: PubKeySecp256k1.decode(sig.pub_key.value).key,
    signature: sig.signature,
    sessionAddr: sig.session_addr,
  };
}

/** Whether `bytes`' signature verifies for the given messages and account. */
export function verifies(bytes: Uint8Array, msgs: readonly AdenaMessage[], acct: SignerAccount): boolean {
  const d = decodeTx(bytes);
  const fee = /^(\d+)ugnot$/u.exec(d.gasFee)?.[1];
  if (fee === undefined) return false;
  const tx: UnsignedTx = { msgs, gasWanted: d.gasWanted, feeUgnot: BigInt(fee), memo: d.memo };
  if (d.signature.length === 0) return false; // an unsigned (simulation) tx verifies for nothing
  return secp256k1.verify(d.signature, signBytes(tx, acct), d.pub, { prehash: true, lowS: true, format: "compact" });
}
