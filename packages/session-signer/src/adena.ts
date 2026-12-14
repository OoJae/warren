// The Adena master signer (docs/design-web.md §3.6, §4.3): a MasterSigner
// over window.adena.DoContract, so the page grants a session (and joins)
// with one approval and the session signer takes over from there.
//
// Verified against onbloc/adena-wallet v1.23.0 (2026-12-01): DoContract
// resolves, never throws, with {code, status, type, message, data}. A dApp's
// DoContract broadcasts with broadcast_tx_sync unless the request asks to
// commit, so TRANSACTION_SUCCESS means "passed CheckTx", not "executed":
// this adapter looks the tx up by hash and reports what the block says.
// A refusal before the block is TRANSACTION_FAILED with data {hash, error,
// log}; a user's "no" is TRANSACTION_REJECTED (4000).

import { WarrenTxError, mapAdenaFailure } from "./errors.ts";
import { isAddress } from "./keys.ts";
import { encodeMessage, signerOf } from "./messages.ts";
import type { Rpc } from "./rpc.ts";
import { simulateUnsigned, unconfirmed, waitForTx, type BroadcastOptions, type MasterSigner } from "./sign.ts";
import type { AdenaMessage, Simulation, TxOutcome } from "./types.ts";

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
  /** Adena switches to this network before the approval when it differs. */
  readonly networkInfo?: { readonly chainId: string; readonly rpcUrl: string };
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
    let resp: AdenaResponse;
    try {
      resp = await adena.DoContract(
        { messages: msgs, memo, networkInfo: { chainId: o.chainId, rpcUrl: o.rpcUrl } },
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

  async function simulate(msgs: readonly AdenaMessage[]): Promise<Simulation> {
    if (o.pubKeyB64 === undefined || o.pubKeyB64 === null) {
      throw new WarrenTxError({ code: "unknown", message: "Can't preview the cost: Adena did not share this account's public key.", detail: address });
    }
    return simulateUnsigned(o.rpc, msgs, o.pubKeyB64);
  }

  return { address, send, simulate };
}
