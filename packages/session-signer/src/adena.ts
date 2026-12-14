// The Adena master signer (docs/design-web.md §3.6, §4.3): a MasterSigner
// over window.adena.DoContract, so the page grants a session (and joins)
// with one approval and the session signer takes over from there.
//
// Read in onbloc/adena-wallet v1.23.0 and v1.24.0 (the source, not the
// running extension): DoContract resolves, never throws, with {code, status,
// type, message, data}. A dApp's DoContract broadcasts with
// broadcast_tx_sync unless the request asks to commit, so
// TRANSACTION_SUCCESS means "passed CheckTx", not "executed": this adapter
// looks the tx up by hash (hex from 1.24) and reports what the block says.
// A refusal before the block is TRANSACTION_FAILED with data {hash, error,
// log}; a user's "no" is TRANSACTION_REJECTED (4000).
//
// Adena simulates a transaction and sets its gas and fee itself, except one
// made only of session messages: that it signs with the gasWanted and
// gasFee the request carries, or with 2,000,000,000 gas for 100,000 ugnot
// when it carries none, which the chain refuses (twenty times under its
// price). So this adapter prices those itself (sessionOnlyFee).

import { WarrenTxError, mapAdenaFailure, type TxErrorCode } from "./errors.ts";
import { DEFAULT_GAS_PRICE, MAX_PRICE_MULTIPLE, gasWantedFor, priceMultiple } from "./gas.ts";
import { isAddress } from "./keys.ts";
import { encodeMessage, signerOf } from "./messages.ts";
import { feeFor } from "./result.ts";
import type { Rpc } from "./rpc.ts";
import { priceSpike, simulateUnsigned, unconfirmed, waitForTx, type BroadcastOptions, type MasterSigner } from "./sign.ts";
import type { AdenaMessage, GasPrice, Simulation, TxOutcome } from "./types.ts";

/** Adena's response wrapper (every method). */
export interface AdenaResponse {
  readonly code: number;
  readonly status: string;
  readonly type: string;
  readonly message: string;
  readonly data?: unknown;
}

export interface AdenaDoContractParams {
  readonly messages: readonly AdenaMessage[];
  readonly memo?: string;
  /** Adena approves on this network, through this endpoint (not stored as Adena's own network). */
  readonly networkInfo?: { readonly chainId: string; readonly rpcUrl: string };
  /**
   * Gas and fee (ugnot) for Adena to sign as they are. Adena 1.23 to 1.24
   * reads them only for a transaction of session messages alone (it sizes
   * any other itself); they are in Adena's SDK types, not on docs.adena.app.
   */
  readonly gasWanted?: number;
  readonly gasFee?: number;
}

export interface AdenaContractOptions {
  readonly withNotification?: boolean;
  readonly isVisibleResult?: boolean;
}

/** The part of window.adena this adapter uses (structural, so a test mock fits). */
export interface AdenaLike {
  DoContract(params: AdenaDoContractParams, options?: AdenaContractOptions): Promise<AdenaResponse>;
}

export interface AdenaSignerOptions extends BroadcastOptions {
  readonly rpc: Rpc;
  readonly chainId: string;
  /** Sent as networkInfo so Adena is on the right network when it asks. */
  readonly rpcUrl: string;
  /** The master account (GetAccount's address). */
  readonly address: string;
  /** The master's public key, base64 (GetAccount's publicKey.value); needed only for simulate(). */
  readonly pubKeyB64?: string | null;
  /** Adena's own result notification (default false: the page reports the result). */
  readonly notify?: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Gas a message of a session-only transaction asks for when the chain cannot
 * size it first (no public key, or the simulation failed): Adena's own
 * session screens fall back to 2,000,000 for one (common/utils/
 * session-admin-gas.ts). A revoke used 935,164 gas on Onyx.
 */
export const SESSION_ONLY_GAS_PER_MESSAGE = 2_000_000n;

/**
 * What a simulation can answer that the real transaction would get too: the
 * chain's refusal of the transaction itself. Shown before Adena asks, as the
 * other signers do, so nobody approves (and, past CheckTx, pays for) a
 * transaction the chain has already refused. Any other simulation failure
 * (no answer, an error Warren does not read) falls back to the fixed gas.
 */
const REFUSALS: ReadonlySet<TxErrorCode> = new Set<TxErrorCode>([
  "session-expired", "session-missing", "too-many-sessions", "spend-limit", "not-allowed",
  "insufficient-funds", "world-refusal", "room-panic", "deposit-cap",
]);

/** A transaction Adena 1.23 to 1.24 signs without simulating it: session grants and revokes, and nothing else. */
export function sessionOnly(msgs: readonly AdenaMessage[]): boolean {
  return msgs.length > 0 && msgs.every((m) => m.type === "/auth.m_create_session" || m.type === "/auth.m_revoke_session");
}

/** A MasterSigner that asks Adena to approve, sign and broadcast. */
export function adenaSigner(adena: AdenaLike, o: AdenaSignerOptions): MasterSigner {
  if (!isAddress(o.address)) throw new RangeError("not an address");
  const address = o.address;

  async function send(msgs: readonly AdenaMessage[], memo: string): Promise<TxOutcome> {
    if (msgs.length === 0) throw new RangeError("no messages");
    for (const m of msgs) if (signerOf(m) !== address) throw new RangeError("a message's signer is not the connected account");
    // The checks the local signers run when they encode a message. Adena
    // signs what it is given (it neither sorts nor checks a package's files),
    // so what the chain would refuse stops here, before the approval window.
    for (const m of msgs) encodeMessage(m);
    const fee = sessionOnly(msgs) ? await sessionOnlyFee(msgs) : null;
    let resp: AdenaResponse;
    try {
      resp = await adena.DoContract(
        { messages: msgs, memo, networkInfo: { chainId: o.chainId, rpcUrl: o.rpcUrl }, ...(fee ?? {}) },
        { withNotification: o.notify ?? false, isVisibleResult: false },
      );
    } catch (e) {
      // Adena resolves on failure; a throw means the extension went away mid-request.
      throw new WarrenTxError({ code: "not-connected", action: "reconnect", message: "Lost contact with Adena.", detail: e instanceof Error ? e.message : String(e) });
    }
    if (resp.status !== "success" || resp.code !== 0) throw mapAdenaFailure(resp);
    const data = isRecord(resp.data) ? resp.data : {};
    const hash = typeof data["hash"] === "string" ? data["hash"] : "";
    if (hash === "") {
      throw new WarrenTxError({ code: "unknown", message: "Adena approved, but did not say which transaction it sent.", detail: resp.type });
    }
    // From here the tx has left: whatever goes wrong looking it up, it may
    // still land, so it is never reported as "not sent" (only a block's own
    // failure, which carries the hash, is a real answer).
    let found: TxOutcome | null;
    try {
      found = await waitForTx(o.rpc, hash, { pollMs: o.pollMs ?? 1000, waitMs: o.waitMs ?? 60_000 });
    } catch (e) {
      if (e instanceof WarrenTxError && e.hash !== null) throw e;
      throw unconfirmed(hash, e instanceof Error ? e.message : "");
    }
    if (found) return found;
    throw unconfirmed(hash, "not in a block after 60 s");
  }

  /**
   * Gas and fee for a session-only transaction, which Adena signs as given:
   * gas from the chain's simulation (× 1.2 + 500k, at least 2M, as every
   * other command), else SESSION_ONLY_GAS_PER_MESSAGE a message; the fee at
   * the chain's gas price, never 0 (Adena would put its own default in).
   * The price is read while the simulation runs, not after it: Adena's
   * window opens only once both are in.
   */
  async function sessionOnlyFee(msgs: readonly AdenaMessage[]): Promise<{ gasWanted: number; gasFee: number }> {
    const [gas, got] = await Promise.all([sessionOnlyGas(msgs), o.rpc.gasPrice().catch((): GasPrice => DEFAULT_GAS_PRICE)]);
    const price = got.gas > 0n ? got : DEFAULT_GAS_PRICE;
    if (priceMultiple(price) > MAX_PRICE_MULTIPLE) throw priceSpike(price);
    const fee = feeFor(gas, price);
    return { gasWanted: Number(gas), gasFee: Number(fee > 0n ? fee : 1n) };
  }

  async function sessionOnlyGas(msgs: readonly AdenaMessage[]): Promise<bigint> {
    const fixed = SESSION_ONLY_GAS_PER_MESSAGE * BigInt(msgs.length);
    if (o.pubKeyB64 === undefined || o.pubKeyB64 === null) return fixed;
    try {
      return gasWantedFor((await simulateUnsigned(o.rpc, msgs, o.pubKeyB64)).gasUsed);
    } catch (e) {
      if (e instanceof WarrenTxError && REFUSALS.has(e.code)) throw e;
      // as in Adena's own session screens: the chain gives its answer to the real transaction
      return fixed;
    }
  }

  async function simulate(msgs: readonly AdenaMessage[]): Promise<Simulation> {
    if (o.pubKeyB64 === undefined || o.pubKeyB64 === null) {
      throw new WarrenTxError({ code: "unknown", message: "Can't preview the cost: Adena did not share this account's public key.", detail: address });
    }
    return simulateUnsigned(o.rpc, msgs, o.pubKeyB64);
  }

  return { address, send, simulate };
}
