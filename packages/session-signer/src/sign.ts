// Signing (docs/design-web.md §4.4–§4.6). The sign bytes are tm2's: sorted
// amino JSON of {chain_id, account_number, sequence, fee, msgs, memo},
// with Go's HTML escapes, signed as secp256k1(sha256(bytes)) in low-S
// compact form. A session signs with the *session account's* number and
// sequence; its signature then carries session_addr, which is not part of
// the sign bytes. The caller of every message stays the master.

import { PubKeySecp256k1, Tx, encodeCharacterSet, sortedJsonStringify } from "@gnolang/tm2-js-client";
import { secp256k1 } from "@noble/curves/secp256k1.js";

import { txHash } from "./encoding.ts";
import { WarrenTxError, gnot } from "./errors.ts";
import {
  DEFAULT_GAS_PRICE, GAS_MAX, GAS_MIN, GAS_PROBE_MAX, MAX_PRICE_MULTIPLE, MASTER_FEE_CEILING, SESSION_FEE_CEILING, allowanceLeft,
  callMessage, gasWantedFor, priceMultiple, probeGas,
} from "./gas.ts";
import { keyFromPrivate, pubKeyFromBase64, addressFromPubKey } from "./keys.ts";
import { PUBKEY_SECP256K1, aminoMessage, carriesCode, encodeMessage, signerOf } from "./messages.ts";
import { feeFor } from "./result.ts";
import type { Rpc } from "./rpc.ts";
import type { AdenaMessage, GasPrice, SessionInfo, Simulation, TxOutcome } from "./types.ts";

/** A transaction before signing. Fees are paid in ugnot by the first signer (the master). */
export interface UnsignedTx {
  readonly msgs: readonly AdenaMessage[];
  readonly gasWanted: bigint;
  readonly feeUgnot: bigint;
  readonly memo: string;
}

export interface SignerAccount {
  readonly chainId: string;
  readonly accountNumber: string;
  readonly sequence: string;
}

/** Whether any string in `v` holds an unpaired UTF-16 surrogate (as tm2-js-client checks). */
function hasLoneSurrogate(v: unknown): boolean {
  if (typeof v === "string") return /\p{Cs}/u.test(v);
  if (Array.isArray(v)) return v.some(hasLoneSurrogate);
  if (typeof v === "object" && v !== null) return Object.entries(v).some(([k, x]) => hasLoneSurrogate(k) || hasLoneSurrogate(x));
  return false;
}

/** The exact bytes tm2 verifies a signature against. */
export function signBytes(tx: UnsignedTx, acct: SignerAccount): Uint8Array {
  if (tx.feeUgnot <= 0n) throw new RangeError("the fee must be positive");
  if (tx.gasWanted <= 0n) throw new RangeError("gas wanted must be positive");
  const doc = {
    chain_id: acct.chainId,
    account_number: acct.accountNumber,
    sequence: acct.sequence,
    fee: { amount: [{ denom: "ugnot", amount: tx.feeUgnot.toString() }], gas: tx.gasWanted.toString() },
    msgs: tx.msgs.map(aminoMessage),
    memo: tx.memo,
  };
  // JSON.stringify writes a lone surrogate as \udXXX, which Go decodes to
  // U+FFFD: the chain would verify different bytes. Refuse instead.
  if (hasLoneSurrogate(doc)) throw new RangeError("text contains a lone UTF-16 surrogate");
  const json = sortedJsonStringify(doc);
  return new TextEncoder().encode(encodeCharacterSet(json));
}

/** Sign and encode a transaction. `sessionAddr` marks a session signature (the key is then the session's). */
export function signTx(
  tx: UnsignedTx, key: { readonly priv: Uint8Array; readonly pub: Uint8Array }, acct: SignerAccount, sessionAddr = "",
): Uint8Array {
  const signature = secp256k1.sign(signBytes(tx, acct), key.priv, { prehash: true, lowS: true, format: "compact" });
  return encodeTx(tx, key.pub, signature, sessionAddr);
}

/**
 * The same transaction with an empty signature: what `.app/simulate` runs.
 * It carries the signer's public key (and session_addr for a session) so the
 * chain applies the same session rules, but it can never be broadcast, so a
 * simulation request leaks nothing anyone could replay (it would fail as
 * /std.UnauthorizedError).
 */
export function unsignedTx(tx: UnsignedTx, pub: Uint8Array, sessionAddr = ""): Uint8Array {
  return encodeTx(tx, pub, new Uint8Array(), sessionAddr);
}

function encodeTx(tx: UnsignedTx, pub: Uint8Array, signature: Uint8Array, sessionAddr: string): Uint8Array {
  return Tx.encode({
    messages: tx.msgs.map(encodeMessage),
    fee: { gas_wanted: tx.gasWanted, gas_fee: `${tx.feeUgnot.toString()}ugnot` },
    signatures: [{
      pub_key: { type_url: PUBKEY_SECP256K1, value: PubKeySecp256k1.encode({ key: pub }).finish() },
      signature,
      session_addr: sessionAddr,
    }],
    memo: tx.memo,
  }).finish();
}

export interface BroadcastOptions {
  /** How often to look the tx up after a timeout (default 2 s). */
  readonly pollMs?: number;
  /** How long to keep looking before reporting `timeout` (default 30 s). */
  readonly waitMs?: number;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Look a tx up by hash until it is found or `waitMs` passes; null if it never shows up. */
export async function waitForTx(rpc: Rpc, hash: string, opts: BroadcastOptions = {}): Promise<TxOutcome | null> {
  const pollMs = opts.pollMs ?? 2000;
  const deadline = Date.now() + (opts.waitMs ?? 30_000);
  for (;;) {
    try {
      const found = await rpc.txByHash(hash);
      if (found) return found;
    } catch (e) {
      if (!(e instanceof WarrenTxError) || (e.code !== "network" && e.code !== "timeout")) throw e;
    }
    if (Date.now() + pollMs > deadline) return null;
    await wait(pollMs);
  }
}

/**
 * broadcast_tx_commit; if the answer times out or the network drops, the tx
 * may still land, so look it up by its locally computed hash and never
 * resend it (§4.6).
 */
export async function broadcast(rpc: Rpc, txBytes: Uint8Array, opts: BroadcastOptions = {}): Promise<TxOutcome> {
  try {
    return await rpc.broadcastCommit(txBytes);
  } catch (e) {
    if (!(e instanceof WarrenTxError) || (e.code !== "timeout" && e.code !== "network")) throw e;
    const hash = txHash(txBytes);
    let found: TxOutcome | null;
    try {
      found = await waitForTx(rpc, hash, opts);
    } catch (x) {
      // It landed and failed: that is a real answer.
      if (x instanceof WarrenTxError && x.hash !== null) throw x;
      throw unconfirmed(hash, x instanceof WarrenTxError ? x.detail : e.detail);
    }
    if (found) return found;
    throw unconfirmed(hash, e.detail);
  }
}

/**
 * The bytes left this page and nobody has seen them land yet. They still
 * may (a mempool keeps a tx for a while), so this is never "not sent": the
 * person checks before trying again, and the page keeps looking (`sentHash`).
 */
export function unconfirmed(hash: string, detail = ""): WarrenTxError {
  return new WarrenTxError({
    code: "unconfirmed", sentHash: hash, detail,
    message: "Sent, but not confirmed yet. It may still land: check before trying again.",
  });
}

/** Something that can sign as the master account: Adena, a burner key, or a test key. */
export interface MasterSigner {
  readonly address: string;
  /** Sign and broadcast `msgs` as one transaction (one approval in a wallet). */
  send(msgs: readonly AdenaMessage[], memo: string): Promise<TxOutcome>;
  /** Simulate `msgs` (nothing is committed): gas, events and storage deposits. */
  simulate(msgs: readonly AdenaMessage[]): Promise<Simulation>;
}

export interface SessionSigner {
  readonly address: string;
  readonly master: string;
  readonly chainId: string;
  /** The session as the chain sees it (cached; `refresh` asks again). Throws `session-missing` if gone. */
  info(refresh?: boolean): Promise<SessionInfo>;
  /** Simulate `<worldPath>.<func>(args…)` signed by the session. Refusals throw; nothing is broadcast. */
  simulate(func: string, args: readonly string[]): Promise<Simulation>;
  /** Sign with gas sized from `sim` and broadcast; resyncs and retries once on a stale sequence. */
  send(func: string, args: readonly string[], sim: Simulation): Promise<TxOutcome>;
}

export interface SignerOptions extends BroadcastOptions {
  /** Memo on every session tx (default ""). */
  readonly memo?: string;
  /** Re-read auth/gasprice after this long (default 10 min). */
  readonly priceTtlMs?: number;
  /**
   * The most one command may pay in fees, in ugnot (default 0.25 GNOT for a
   * session, 1 GNOT for a key that is its own master). A command that would
   * cost more is refused, never signed.
   */
  readonly maxFeeUgnot?: bigint;
}

/** Refusal for a gas price far above the chain's floor (a spike under load, or a node that lies). */
export function priceSpike(p: GasPrice): WarrenTxError {
  return new WarrenTxError({
    code: "price-spike", action: "retry", detail: `gasprice=${p.amount.toString()}ugnot/${p.gas.toString()}gas`,
    message: `Gas costs about ${priceMultiple(p).toString()}× its usual price on the chain right now, so Warren did not send this. Try again in a while.`,
  });
}

/**
 * A gas price cache: refetched after `ttl` or on demand (InsufficientFee).
 * A price above MAX_PRICE_MULTIPLE × the floor is refused, not paid.
 */
function priceCache(rpc: Rpc, ttl: number): { get(force?: boolean): Promise<GasPrice> } {
  let cached: { price: GasPrice; at: number } | null = null;
  const checked = (p: GasPrice): GasPrice => {
    if (priceMultiple(p) > MAX_PRICE_MULTIPLE) throw priceSpike(p);
    return p;
  };
  return {
    async get(force = false) {
      if (!force && cached && Date.now() - cached.at < ttl) return checked(cached.price);
      try {
        cached = { price: await rpc.gasPrice(), at: Date.now() };
      } catch (e) {
        if (cached) return checked(cached.price);
        if (e instanceof WarrenTxError && (e.code === "network" || e.code === "timeout")) return DEFAULT_GAS_PRICE;
        throw e;
      }
      return checked(cached.price);
    },
  };
}

/** Refusal for one command whose fee would pass the signer's ceiling. */
function feeCeilingError(fee: bigint, ceiling: bigint): WarrenTxError {
  return new WarrenTxError({
    code: "price-spike", action: "retry", detail: `fee=${fee.toString()}ugnot ceiling=${ceiling.toString()}ugnot`,
    message: `That command would cost ${gnot(fee)} GNOT in fees, more than the ${gnot(ceiling)} GNOT Warren lets one command spend. Nothing was sent.`,
  });
}

function clampGas(g: bigint): bigint {
  return g < GAS_MIN ? GAS_MIN : g > GAS_MAX ? GAS_MAX : g;
}

/** The gas a retry after OutOfGas asks for: ceil(used × 1.5) + 500k, clamped. */
export function retryGasFor(used: bigint): bigint {
  return clampGas((used * 15n + 9n) / 10n + 500_000n);
}

/** One call at a time per signer, so sequences never race. */
function serial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** Below this probe a spend-limit refusal in simulation is real, not caused by the probe's own fee. */
const SMALL_PROBE = 20_000_000n;

/**
 * A signer for one session key acting for `master` on `worldPath`
 * (§4.4). It keeps the session's sequence locally and resyncs from the
 * chain when a signature is refused as stale.
 */
export function sessionSigner(
  rpc: Rpc, chainId: string, master: string, worldPath: string,
  key: { readonly priv: Uint8Array; readonly pub: Uint8Array }, opts: SignerOptions = {},
): SessionSigner {
  const kp = keyFromPrivate(key.priv);
  if (addressFromPubKey(key.pub) !== kp.address) throw new RangeError("public key does not match the private key");
  const address = kp.address;
  const price = priceCache(rpc, opts.priceTtlMs ?? 600_000);
  const memo = opts.memo ?? "";
  const ceiling = opts.maxFeeUgnot ?? SESSION_FEE_CEILING;
  const exclusive = serial();
  let cached: SessionInfo | null = null;
  let sequence: bigint | null = null;
  // Fees and deposits of txs committed since `cached` was read: spend_used
  // moves on chain, and rereading it before every command would cost a
  // round trip. Before refusing locally, the signer rereads.
  let spentSinceRead = 0n;
  let clockSkew = 0;

  async function info(refresh = false): Promise<SessionInfo> {
    if (cached && !refresh) return cached;
    const [s, st] = await Promise.all([rpc.session(master, address), rpc.status()]);
    clockSkew = st.time - Date.now() / 1000;
    if (st.chainId !== chainId) {
      throw new WarrenTxError({ code: "not-connected", action: "reconnect", message: `This node is on ${st.chainId}, not ${chainId}.`, detail: st.chainId });
    }
    if (!s || s.master !== master) {
      cached = null;
      sequence = null;
      throw new WarrenTxError({ code: "session-missing", action: "renew", message: "This session was revoked or doesn't exist on this network.", detail: address });
    }
    cached = s;
    sequence = BigInt(s.sequence);
    spentSinceRead = 0n;
    return s;
  }

  const chainNow = (): number => Math.floor(Date.now() / 1000 + clockSkew);

  function expiredError(s: SessionInfo): WarrenTxError {
    return new WarrenTxError({ code: "session-expired", action: "renew", message: "Your play session expired.", detail: `expires_at=${String(s.expiresAt)}` });
  }

  // Spend-limit errors this signer raised itself (not the chain's answer).
  const localRefusals = new WeakSet<WarrenTxError>();

  function spendLimitError(s: SessionInfo, partly = false): WarrenTxError {
    const e = new WarrenTxError({
      code: "spend-limit", action: "raise", ugnot: s.spendLimit, detail: `spend_used=${s.spendUsed.toString()} limit=${s.spendLimit.toString()}`,
      message: partly
        ? `What's left of today's allowance (${gnot(s.spendLimit)} GNOT) can't pay for this command.`
        : `Today's allowance is used up (${gnot(s.spendLimit)} GNOT).`,
    });
    localRefusals.add(e);
    return e;
  }

  /** The session (unexpired) and what it may still spend now. */
  async function allowance(refresh = false): Promise<{ s: SessionInfo; left: bigint }> {
    const s = await info(refresh);
    const now = chainNow();
    if (s.expiresAt > 0 && now >= s.expiresAt) throw expiredError(s);
    const left = allowanceLeft(s, now) - spentSinceRead;
    return { s, left: left > 0n ? left : 0n };
  }

  function build(func: string, args: readonly string[], gasWanted: bigint, fee: bigint): UnsignedTx {
    return { msgs: [callMessage(master, worldPath, func, args)], gasWanted, feeUgnot: fee, memo };
  }

  async function sign(tx: UnsignedTx): Promise<Uint8Array> {
    const s = await info();
    if (sequence === null) sequence = BigInt(s.sequence);
    return signTx(tx, key, { chainId, accountNumber: s.accountNumber, sequence: sequence.toString() }, address);
  }

  async function simulateOnce(func: string, args: readonly string[], probe?: bigint): Promise<Simulation> {
    const { s, left } = await allowance();
    const p = await price.get();
    const byAllowance = probeGas(left, p);
    const byCeiling = probeGas(ceiling, p);
    const gas = probe ?? (byCeiling < byAllowance ? byCeiling : byAllowance);
    if (gas <= 0n) throw spendLimitError(s);
    try {
      // Unsigned (§4.5): the simulation request is not a transaction anyone could broadcast.
      return await rpc.simulate(unsignedTx(build(func, args, gas, feeFor(gas, p) || 1n), key.pub, address));
    } catch (e) {
      // A capped probe ran out of gas: the command needs more gas than the
      // allowance (or the fee ceiling) buys, not a better estimate.
      if (e instanceof WarrenTxError && e.code === "out-of-gas" && probe === undefined && gas < GAS_PROBE_MAX) {
        if (gas === byCeiling && byCeiling < byAllowance) throw feeCeilingError(feeFor(gasWantedFor(gas), p), ceiling);
        throw spendLimitError(s, true);
      }
      throw e;
    }
  }

  async function simulate(func: string, args: readonly string[]): Promise<Simulation> {
    try {
      return await simulateOnce(func, args);
    } catch (e) {
      if (!(e instanceof WarrenTxError)) throw e;
      if (e.code === "session-missing" || e.code === "session-expired") cached = null;
      // The probe's own fee counts against the allowance in simulation; a
      // smaller probe tells a real limit from one the probe caused.
      if (e.code === "spend-limit" && !localRefusals.has(e)) {
        const { left } = await allowance(true);
        if (probeGas(left, await price.get()) > SMALL_PROBE) return simulateOnce(func, args, SMALL_PROBE);
      }
      throw e;
    }
  }

  async function sendOnce(func: string, args: readonly string[], gasWanted: bigint, depositUgnot: bigint): Promise<TxOutcome> {
    const fee = feeFor(gasWanted, await price.get()) || 1n;
    if (fee > ceiling) throw feeCeilingError(fee, ceiling);
    let budget = await allowance();
    if (budget.left < fee + depositUgnot) {
      budget = await allowance(true);
      if (budget.left < fee + depositUgnot) throw spendLimitError(budget.s);
    }
    const bytes = await sign(build(func, args, gasWanted, fee));
    try {
      const out = await broadcast(rpc, bytes, opts);
      sequence = (sequence ?? 0n) + 1n;
      spentSinceRead += (out.feeUgnot ?? fee) + out.depositUgnot;
      return out;
    } catch (e) {
      if (e instanceof WarrenTxError && e.hash !== null) {
        // It landed and failed: the sequence was used and the fee charged.
        sequence = (sequence ?? 0n) + 1n;
        spentSinceRead += fee;
      } else if (e instanceof WarrenTxError && (e.code === "timeout" || e.code === "unconfirmed")) {
        // It may still land: reread the sequence before the next command.
        cached = null;
        sequence = null;
      }
      throw e;
    }
  }

  async function send(func: string, args: readonly string[], sim: Simulation): Promise<TxOutcome> {
    let gas = gasWantedFor(sim.gasUsed);
    let deposit = sim.depositUgnot;
    let retried = false;
    for (;;) {
      try {
        return await sendOnce(func, args, gas, deposit);
      } catch (e) {
        if (!(e instanceof WarrenTxError) || retried) throw e;
        retried = true;
        if (e.code === "sequence") {
          await info(true);
        } else if (e.code === "out-of-gas" && e.hash !== null) {
          const again = await simulate(func, args);
          gas = retryGasFor(again.gasUsed > sim.gasUsed ? again.gasUsed : sim.gasUsed);
          deposit = again.depositUgnot;
        } else if (e.code === "insufficient-fee") {
          await price.get(true);
        } else {
          if (e.code === "session-missing" || e.code === "session-expired") cached = null;
          throw e;
        }
      }
    }
  }

  return {
    address, master, chainId,
    info: (refresh) => exclusive(() => info(refresh)),
    simulate: (func, args) => exclusive(() => simulate(func, args)),
    send: (func, args, sim) => exclusive(() => send(func, args, sim)),
  };
}

/**
 * A master signer over a key held in this process: the burner (§2.3), and
 * the "local master" that plays Adena's role in tests. Same interface as
 * the Adena adapter (adenaSigner).
 */
export function keySigner(
  rpc: Rpc, chainId: string, key: { readonly priv: Uint8Array; readonly pub: Uint8Array }, opts: SignerOptions = {},
): MasterSigner {
  const kp = keyFromPrivate(key.priv);
  if (addressFromPubKey(key.pub) !== kp.address) throw new RangeError("public key does not match the private key");
  const address = kp.address;
  const price = priceCache(rpc, opts.priceTtlMs ?? 600_000);
  const ceiling = opts.maxFeeUgnot ?? MASTER_FEE_CEILING;
  const exclusive = serial();

  function checkSigner(msgs: readonly AdenaMessage[]): void {
    if (msgs.length === 0) throw new RangeError("no messages");
    for (const m of msgs) if (signerOf(m) !== address) throw new RangeError(`message signer ${signerOf(m)} is not this key (${address})`);
  }

  async function account(): Promise<{ accountNumber: string; sequence: string; ugnot: bigint }> {
    const a = await rpc.account(address);
    if (!a) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account has no GNOT yet.", detail: address });
    return a;
  }

  async function simulate(msgs: readonly AdenaMessage[]): Promise<Simulation> {
    checkSigner(msgs);
    const [a, p] = await Promise.all([account(), price.get()]);
    const byBalance = probeGas(a.ugnot, p);
    const byCeiling = probeGas(ceiling, p);
    const gas = byCeiling < byBalance ? byCeiling : byBalance;
    if (gas <= 0n) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account is out of GNOT.", detail: address });
    const tx: UnsignedTx = { msgs, gasWanted: gas, feeUgnot: feeFor(gas, p) || 1n, memo: "" };
    try {
      // Unsigned: nothing in the request could be broadcast (a signed probe
      // with send="…ugnot" would be a second, replayable tip). A package
      // deploy is the exception: the chain simulates code only with a real
      // signature (gnolang/gno#6088). That probe carries no coins, holds the
      // same package the person is about to send and the account's current
      // sequence, so replayed it lands instead of the real one, never beside it.
      return await rpc.simulate(msgs.some(carriesCode) ? signTx(tx, key, { chainId, ...a }) : unsignedTx(tx, key.pub));
    } catch (e) {
      // A capped probe ran out of gas: the command needs more gas than the balance (or the fee ceiling) buys.
      if (e instanceof WarrenTxError && e.code === "out-of-gas" && gas < GAS_PROBE_MAX) {
        if (gas === byCeiling && byCeiling < byBalance) throw feeCeilingError(feeFor(gasWantedFor(gas), p), ceiling);
        throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account can't pay for this command.", detail: e.detail });
      }
      throw e;
    }
  }

  async function sendWith(msgs: readonly AdenaMessage[], memo: string, gasWanted: bigint): Promise<TxOutcome> {
    const [a, p] = await Promise.all([account(), price.get()]);
    const fee = feeFor(gasWanted, p) || 1n;
    if (fee > ceiling) throw feeCeilingError(fee, ceiling);
    const tx: UnsignedTx = { msgs, gasWanted, feeUgnot: fee, memo };
    return broadcast(rpc, signTx(tx, key, { chainId, ...a }), opts);
  }

  async function send(msgs: readonly AdenaMessage[], memo: string): Promise<TxOutcome> {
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
        else if (e.code === "insufficient-fee") await price.get(true);
        else if (e.code !== "sequence") throw e;
      }
    }
  }

  return {
    address,
    send: (msgs, memo) => exclusive(() => send(msgs, memo)),
    simulate: (msgs) => exclusive(() => simulate(msgs)),
  };
}

export interface UnsignedSimOptions {
  /** Probe gas (default: what the account's balance buys, at most 80M). */
  readonly gasWanted?: bigint;
}

/**
 * Simulate messages for an account we only know the public key of (an
 * Adena master, before it approves anything): the signature is left empty,
 * which `.app/simulate` accepts for m_call and session messages, never for
 * a package deploy (refused here as `unsupported`). Used for the Join
 * dialog's cost preview.
 */
export async function simulateUnsigned(
  rpc: Rpc, msgs: readonly AdenaMessage[], pubKeyB64: string, opts: UnsignedSimOptions = {},
): Promise<Simulation> {
  if (msgs.some(carriesCode)) {
    throw new WarrenTxError({
      code: "unsupported", detail: "simulate requires a signature for code (gnolang/gno#6088)",
      message: "The chain previews the cost of new code only for a signed transaction, so the wallet sizes this one itself.",
    });
  }
  const pub = pubKeyFromBase64(pubKeyB64);
  const address = addressFromPubKey(pub);
  for (const m of msgs) if (signerOf(m) !== address) throw new RangeError("message signer does not match the public key");
  const [a, p] = await Promise.all([rpc.account(address), rpc.gasPrice()]);
  if (!a) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account has no GNOT yet.", detail: address });
  const gas = opts.gasWanted ?? probeGas(a.ugnot, p);
  if (gas <= 0n) throw new WarrenTxError({ code: "insufficient-funds", action: "faucet", message: "Your account is out of GNOT.", detail: address });
  const tx: UnsignedTx = { msgs, gasWanted: gas, feeUgnot: feeFor(gas, p) || 1n, memo: "" };
  return rpc.simulate(unsignedTx(tx, pub));
}
