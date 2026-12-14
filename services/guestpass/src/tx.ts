// Transactions the pool signs with its own keys: world calls and session
// grants (built by @warren/session-signer), plus two messages that package
// has no builder for, a bank send (the treasury tops an account up) and
// /auth.m_revoke_all_sessions (every session of an account in one message,
// whether or not this process knows about it). The sign bytes follow
// session-signer's signBytes exactly; only the message table is larger.

import { MsgRevokeAllSessions, MsgSend } from "@gnolang/gno-js-client";
import { PubKeySecp256k1, Tx, encodeCharacterSet, sortedJsonStringify } from "@gnolang/tm2-js-client";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import {
  PUBKEY_SECP256K1, WarrenTxError, aminoMessage, broadcast, encodeMessage, feeFor, gasWantedFor, probeGas, retryGasFor,
  type AdenaMessage, type KeyPair, type Rpc, type Simulation, type TxOutcome,
} from "@warren/session-signer";

export type BankSend = { readonly type: "/bank.MsgSend"; readonly value: { readonly from_address: string; readonly to_address: string; readonly amount: string } };
export type RevokeAll = { readonly type: "/auth.m_revoke_all_sessions"; readonly value: { readonly creator: string } };
export type PoolMsg = AdenaMessage | BankSend | RevokeAll;

export function sendMsg(from: string, to: string, ugnot: bigint): BankSend {
  if (ugnot <= 0n) throw new RangeError("a send must move a positive amount");
  return { type: "/bank.MsgSend", value: { from_address: from, to_address: to, amount: `${ugnot.toString()}ugnot` } };
}

export function revokeAllMsg(creator: string): RevokeAll {
  return { type: "/auth.m_revoke_all_sessions", value: { creator } };
}

/** What the bank sends among these messages move, in ugnot. */
export function outgoing(msgs: readonly PoolMsg[]): bigint {
  let n = 0n;
  for (const m of msgs) if (m.type === "/bank.MsgSend") n += BigInt(m.value.amount.replace(/ugnot$/u, ""));
  return n;
}

function isAdena(m: PoolMsg): m is AdenaMessage {
  return m.type !== "/bank.MsgSend" && m.type !== "/auth.m_revoke_all_sessions";
}

export function signerOfMsg(m: PoolMsg): string {
  switch (m.type) {
    case "/bank.MsgSend":
      return m.value.from_address;
    case "/vm.m_call":
      return m.value.caller;
    default:
      return m.value.creator;
  }
}

function amino(m: PoolMsg): Record<string, unknown> {
  if (isAdena(m)) return aminoMessage(m);
  if (m.type === "/bank.MsgSend") return { "@type": m.type, ...m.value };
  return { "@type": m.type, creator: m.value.creator };
}

function encode(m: PoolMsg): { type_url: string; value: Uint8Array } {
  if (isAdena(m)) return encodeMessage(m);
  if (m.type === "/bank.MsgSend") return { type_url: m.type, value: MsgSend.encode({ ...m.value }).finish() };
  return { type_url: m.type, value: MsgRevokeAllSessions.encode({ creator: m.value.creator }).finish() };
}

export interface Unsigned {
  readonly msgs: readonly PoolMsg[];
  readonly gasWanted: bigint;
  readonly feeUgnot: bigint;
  readonly memo: string;
}

function signDoc(tx: Unsigned, chainId: string, accountNumber: string, sequence: string): Uint8Array {
  const doc = {
    chain_id: chainId,
    account_number: accountNumber,
    sequence,
    fee: { amount: [{ denom: "ugnot", amount: tx.feeUgnot.toString() }], gas: tx.gasWanted.toString() },
    msgs: tx.msgs.map(amino),
    memo: tx.memo,
  };
  return new TextEncoder().encode(encodeCharacterSet(sortedJsonStringify(doc)));
}

function encodeTx(tx: Unsigned, pub: Uint8Array, signature: Uint8Array, sessionAddr = ""): Uint8Array {
  return Tx.encode({
    messages: tx.msgs.map(encode),
    fee: { gas_wanted: tx.gasWanted, gas_fee: `${tx.feeUgnot.toString()}ugnot` },
    signatures: [{ pub_key: { type_url: PUBKEY_SECP256K1, value: PubKeySecp256k1.encode({ key: pub }).finish() }, signature, session_addr: sessionAddr }],
    memo: tx.memo,
  }).finish();
}

/**
 * Signs any of these messages by hand, with a given account number and
 * sequence, and (for a session key) its session address: what a pass
 * holder who skips every client check can send. The tests use it to show
 * what the chain itself refuses.
 */
export function signRaw(
  tx: Unsigned, key: { readonly priv: Uint8Array; readonly pub: Uint8Array }, chainId: string,
  acct: { readonly accountNumber: string; readonly sequence: string }, sessionAddr = "",
): Uint8Array {
  const sig = secp256k1.sign(signDoc(tx, chainId, acct.accountNumber, acct.sequence), key.priv, { prehash: true, lowS: true, format: "compact" });
  return encodeTx(tx, key.pub, sig, sessionAddr);
}

/** The most one pool transaction may pay in fees: 0.2 GNOT (a lease is about 0.015). */
export const POOL_FEE_CEILING = 200_000n;

/** One call at a time per key, so an account's sequence never races. */
function serial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

export interface PoolSigner {
  readonly address: string;
  simulate(msgs: readonly PoolMsg[]): Promise<Simulation>;
  /** Simulate, size gas from it (× 1.2 + 500k), sign and broadcast. One retry after a stale sequence, a low fee or a gas shortfall. */
  send(msgs: readonly PoolMsg[], memo: string): Promise<TxOutcome>;
}

export function poolSigner(rpc: Rpc, chainId: string, key: KeyPair): PoolSigner {
  const exclusive = serial();
  const address = key.address;

  function check(msgs: readonly PoolMsg[]): void {
    if (msgs.length === 0) throw new RangeError("no messages");
    for (const m of msgs) if (signerOfMsg(m) !== address) throw new RangeError(`message signer ${signerOfMsg(m)} is not this key`);
  }

  async function account(): Promise<{ accountNumber: string; sequence: string; ugnot: bigint }> {
    const a = await rpc.account(address);
    if (!a) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: `${address} has no GNOT yet.`, detail: address });
    return a;
  }

  async function simulate(msgs: readonly PoolMsg[]): Promise<Simulation> {
    check(msgs);
    const [a, p] = await Promise.all([account(), rpc.gasPrice()]);
    // The probe's fee is taken before the messages run, so it must leave
    // what the bank sends move (a drain sends all but a few thousand ugnot).
    const byBalance = probeGas(a.ugnot - outgoing(msgs), p);
    const byCeiling = probeGas(POOL_FEE_CEILING, p);
    const gas = byCeiling < byBalance ? byCeiling : byBalance;
    if (gas <= 0n) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: `${address} is out of GNOT.`, detail: address });
    const tx: Unsigned = { msgs, gasWanted: gas, feeUgnot: feeFor(gas, p) || 1n, memo: "" };
    return rpc.simulate(encodeTx(tx, key.pub, new Uint8Array()));
  }

  async function sendWith(msgs: readonly PoolMsg[], memo: string, gasWanted: bigint): Promise<TxOutcome> {
    const [a, p] = await Promise.all([account(), rpc.gasPrice()]);
    const fee = feeFor(gasWanted, p) || 1n;
    if (fee > POOL_FEE_CEILING) {
      throw new WarrenTxError({ code: "price-spike", action: "retry", message: `A pool transaction would pay ${fee.toString()} ugnot in fees; refused.`, detail: `fee=${fee.toString()}` });
    }
    return broadcast(rpc, signRaw({ msgs, gasWanted, feeUgnot: fee, memo }, key, chainId, a));
  }

  async function send(msgs: readonly PoolMsg[], memo: string): Promise<TxOutcome> {
    const sim = await simulate(msgs);
    let gas = gasWantedFor(sim.gasUsed);
    let retried = false;
    for (;;) {
      try {
        return await sendWith(msgs, memo, gas);
      } catch (e) {
        if (!(e instanceof WarrenTxError) || retried) throw e;
        retried = true;
        if (e.code === "out-of-gas" && e.hash !== null) gas = retryGasFor((await simulate(msgs)).gasUsed);
        else if (e.code !== "sequence" && e.code !== "insufficient-fee") throw e;
      }
    }
  }

  return {
    address,
    simulate: (msgs) => exclusive(() => simulate(msgs)),
    send: (msgs, memo) => exclusive(() => send(msgs, memo)),
  };
}
