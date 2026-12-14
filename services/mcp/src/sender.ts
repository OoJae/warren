// The server's only transaction: world.Do(command), signed by the session
// key the operator granted. Built on @warren/session-signer's primitives
// (sign bytes, unsigned simulation, broadcast without resend, chain error
// mapping), in the shape of services/resident's sender:
//
//   1. read the session: refuse once it has expired or its allowance can no
//      longer pay, and refuse a grant wider than the one setup prints (any
//      path but the world realm, no expiry or one past 7 days, or more than
//      10 GNOT it could spend before it expires), all as a StopError;
//   2. simulate, unsigned, with a probe the allowance and the fee cap can
//      pay for. A refusal here (the world's, a room's, the chain's) costs
//      nothing, and the simulation also gives the world's answer, so a dry
//      run shows what the command would do;
//   3. refuse a command whose deposit is over the cap (the simulated tx
//      carries max_deposit = the cap, so the chain refuses it there too),
//      whose fee is over the cap, or that the allowance cannot cover;
//   4. gas wanted = ceil(simulated x 1.2), the fee at the chain's price,
//      max_deposit = the cap (the chain enforces it too); sign with the
//      session account's number and sequence and session_addr, broadcast
//      once (a lost answer is looked up by hash, never resent).

import { ResponseDeliverTx } from "@gnolang/tm2-js-client";
import {
  GAS_MAX, MAX_PRICE_MULTIPLE, WarrenTxError, addressFromPubKey, allowanceLeft, broadcast, decodeSimulatedEvents, depositOf, feeFor,
  fromBase64, gnot, mapChainError, parseGnoResults, priceMultiple, probeGas, signTx, toBase64, unsignedTx,
  type AdenaMessage, type ChainEvent, type GasPrice, type Rpc, type SessionInfo, type UnsignedTx,
} from "@warren/session-signer";

import { GRANT_CLOCK_SKEW_SEC, GRANT_SPEND_CEILING_UGNOT, MAX_EXPIRES_SEC, grantSpendBound } from "./config.ts";

/** gas wanted = ceil(simulated x 1.2). */
export function gasFor(simulated: bigint): bigint {
  const g = (simulated * 12n + 9n) / 10n;
  return g > GAS_MAX ? GAS_MAX : g;
}

/** The largest probe a simulation runs with (no launch command used more than 20M). */
export const PROBE_MAX = 60_000_000n;
/** Below this the allowance cannot pay for any command (a look is about 6.5M gas). */
export const PROBE_MIN = 5_000_000n;

export type StopReason = "session-expired" | "session-missing" | "spend-limit" | "not-allowed" | "insufficient-funds" | "wrong-chain" | "grant-too-wide";

/** The session is over or cannot pay: no command can be sent until the operator grants a new one. */
export class StopError extends Error {
  override readonly name = "StopError";
  readonly reason: StopReason;
  constructor(reason: StopReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

export interface SenderLimits {
  readonly maxDepositUgnot: bigint;
  readonly maxFeeUgnot: bigint;
}

export interface SenderOptions {
  readonly rpc: Rpc;
  /** The node's URL: simulations that need the world's answer are posted here directly. */
  readonly rpcUrl: string;
  readonly chainId: string;
  /** The operator's account: the caller of every Do. */
  readonly master: string;
  readonly world: string;
  /** The session key. Kept in this closure; never logged. */
  readonly key: { readonly priv: Uint8Array; readonly pub: Uint8Array };
  readonly limits: SenderLimits;
  readonly memo?: string;
  /** Unix seconds, local clock (tests replace it). */
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
}

export interface Budget {
  readonly session: SessionInfo;
  /** What the session may still spend now (ugnot). */
  readonly left: bigint;
  /** Chain time, or the local clock if that is later. */
  readonly now: number;
  readonly height: number;
}

/** A simulated Do: what the world would answer, and what it would cost. */
export interface Preview {
  readonly command: string;
  readonly reply: string;
  readonly gasSimulated: bigint;
  readonly gasWanted: bigint;
  readonly feeUgnot: bigint;
  readonly depositUgnot: bigint;
  readonly events: readonly ChainEvent[];
  readonly budget: Budget;
}

export interface Receipt {
  readonly command: string;
  /** What the world answered (untrusted text: rooms write part of it). */
  readonly reply: string;
  readonly hash: string;
  readonly height: number;
  readonly gasSimulated: bigint;
  readonly gasWanted: bigint;
  readonly gasUsed: bigint | null;
  readonly feeUgnot: bigint;
  readonly depositUgnot: bigint;
}

export interface Sender {
  readonly sessionAddress: string;
  readonly master: string;
  budget(): Promise<Budget>;
  /** Simulates Do(command) as the session and checks it against the caps; throws WarrenTxError on refusal, StopError when the session cannot go on. */
  preview(command: string): Promise<Preview>;
  /** Signs and sends a previewed command, with the gas and fee its preview found. */
  send(pv: Preview): Promise<Receipt>;
  /** preview, then send. */
  act(command: string): Promise<Receipt>;
  /** Simulates any world function as the session, without sending. */
  probe(func: string, args: readonly string[]): Promise<{ gasUsed: bigint; depositUgnot: bigint; reply: string }>;
}

const STOP_CODES: Readonly<Record<string, StopReason>> = {
  "session-expired": "session-expired",
  "session-missing": "session-missing",
  "spend-limit": "spend-limit",
  "not-allowed": "not-allowed",
  "insufficient-funds": "insufficient-funds",
};

/**
 * Why the server will not sign under this grant, or null. The server signs
 * only under a grant as narrow as the one setup prints: calls to the world
 * realm and nothing else, an expiry at most 7 days away, and at most
 * GRANT_SPEND_CEILING_UGNOT it could spend before then. A wider grant (an
 * Adena or gnomcp grant with "*", no expiry, a large limit) would leave a
 * key on disk that could spend that much anywhere if the state file leaked.
 */
export function grantProblem(s: SessionInfo, world: string, now: number): string | null {
  const want = `vm/exec:${world}`;
  if (s.allowPaths.length !== 1 || s.allowPaths[0] !== want) {
    return `the session may call ${s.allowPaths.join(", ") || "nothing listed"}; this server signs only under a grant for ${want} alone`;
  }
  if (s.expiresAt <= 0) return "the session never expires; this server signs only under a grant that expires within 7 days";
  if (s.expiresAt > now + MAX_EXPIRES_SEC + GRANT_CLOCK_SKEW_SEC) {
    return `the session expires at ${new Date(s.expiresAt * 1000).toISOString()}, more than 7 days from now; this server signs only under a grant that expires within 7 days`;
  }
  const bound = grantSpendBound(s.spendLimit, s.spendPeriod, s.expiresAt - now);
  if (bound > GRANT_SPEND_CEILING_UGNOT) {
    return `the session could spend up to ${bound.toString()} ugnot before it expires; this server signs only under a grant of at most ${GRANT_SPEND_CEILING_UGNOT.toString()} ugnot (${gnot(GRANT_SPEND_CEILING_UGNOT)} GNOT)`;
  }
  return null;
}

/** The StopError a chain refusal means, if it means the session cannot go on. */
export function stopOf(e: unknown): StopError | null {
  if (e instanceof StopError) return e;
  if (e instanceof WarrenTxError) {
    const r = STOP_CODES[e.code];
    if (r !== undefined) return new StopError(r, e.message);
  }
  return null;
}

/** The message of an /abci.StringError Any (field 1), or "". */
function stringErrorText(err: { type_url: string; value: Uint8Array } | undefined): string {
  if (err?.type_url !== "/abci.StringError" || err.value.length < 2 || err.value[0] !== 0x0a) return "";
  let len = 0;
  let shift = 0;
  let i = 1;
  for (; i < err.value.length && i < 6; i++) {
    const b = err.value[i] ?? 0;
    len |= (b & 0x7f) << shift;
    shift += 7;
    if ((b & 0x80) === 0) {
      i++;
      break;
    }
  }
  return new TextDecoder().decode(err.value.slice(i, i + len));
}

interface SimResult {
  readonly gasUsed: bigint;
  readonly events: readonly ChainEvent[];
  readonly depositUgnot: bigint;
  readonly reply: string;
}

/**
 * `.app/simulate` with the world's answer: the session-signer's simulate
 * keeps gas, events and deposit, and this also decodes the result data
 * (Do's returned text). Refusals map to the same WarrenTxError codes.
 */
export async function simulateWithReply(url: string, txBytes: Uint8Array, doFetch: typeof fetch = fetch): Promise<SimResult> {
  let body: Record<string, unknown>;
  try {
    const res = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path: ".app/simulate", data: toBase64(txBytes) } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    body = (await res.json()) as Record<string, unknown>;
  } catch (e) {
    throw new WarrenTxError({ code: "network", message: "Can't reach the network.", detail: e instanceof Error ? e.message : String(e), action: "retry" });
  }
  const response = ((body["result"] as Record<string, unknown> | undefined)?.["response"] ?? {}) as Record<string, unknown>;
  const base = (response["ResponseBase"] ?? {}) as Record<string, unknown>;
  const err = base["Error"] as Record<string, unknown> | null | undefined;
  if (err !== null && err !== undefined && typeof err === "object") {
    const log = typeof base["Log"] === "string" ? base["Log"] : "";
    throw mapChainError(typeof err["@type"] === "string" ? err["@type"] : "", log);
  }
  const value = typeof response["Value"] === "string" ? response["Value"] : "";
  if (value === "") throw new WarrenTxError({ code: "unknown", message: "Something went wrong.", detail: "empty simulate response" });
  const res = ResponseDeliverTx.decode(fromBase64(value));
  const rb = res.response_base;
  if (rb?.error) {
    const t = stringErrorText(rb.error);
    throw mapChainError(rb.error.type_url, t !== "" && !rb.log.includes(t) ? `${rb.log}\n${t}` : rb.log);
  }
  const events = decodeSimulatedEvents(rb?.events ?? []);
  let reply = "";
  if (rb && rb.data.length > 0) {
    try {
      reply = parseGnoResults(rb.data)[0] ?? "";
    } catch {
      reply = "";
    }
  }
  return { gasUsed: res.gas_used, events, depositUgnot: depositOf(events), reply };
}

export function sessionSender(o: SenderOptions): Sender {
  const sessionAddress = addressFromPubKey(o.key.pub);
  const nowLocal = o.now ?? ((): number => Math.floor(Date.now() / 1000));
  const memo = o.memo ?? "";
  const maxDeposit = `${o.limits.maxDepositUgnot.toString()}ugnot`;
  const doFetch = o.fetch ?? fetch;

  function build(func: string, args: readonly string[], gasWanted: bigint, feeUgnot: bigint): UnsignedTx {
    const msg: AdenaMessage = {
      type: "/vm.m_call",
      value: { caller: o.master, send: "", max_deposit: maxDeposit, pkg_path: o.world, func, args: [...args] },
    };
    return { msgs: [msg], gasWanted, feeUgnot, memo };
  }

  async function budget(): Promise<Budget> {
    const [s, st] = await Promise.all([o.rpc.session(o.master, sessionAddress), o.rpc.status()]);
    if (st.chainId !== o.chainId) throw new StopError("wrong-chain", `The node is on ${st.chainId}, not ${o.chainId}.`);
    if (!s || s.master !== o.master) throw new StopError("session-missing", "The session was revoked or never created on this network.");
    const now = Math.max(st.time, nowLocal());
    if (s.expiresAt > 0 && now >= s.expiresAt) {
      throw new StopError("session-expired", `The session expired at ${new Date(s.expiresAt * 1000).toISOString()}.`);
    }
    const wide = grantProblem(s, o.world, now);
    if (wide !== null) throw new StopError("grant-too-wide", `Not signing: ${wide}. Revoke it and grant the one \`warren-mcp setup\` prints.`);
    return { session: s, left: allowanceLeft(s, now), now, height: st.height };
  }

  async function price(): Promise<GasPrice> {
    const p = await o.rpc.gasPrice();
    if (priceMultiple(p) > MAX_PRICE_MULTIPLE) {
      throw new WarrenTxError({ code: "price-spike", action: "retry", message: "Gas is far above its usual price; not sending now.", detail: `${p.amount.toString()}ugnot/${p.gas.toString()}gas` });
    }
    return p;
  }

  async function simulateAs(func: string, args: readonly string[], b: Budget, p: GasPrice): Promise<SimResult> {
    const byAllowance = probeGas(b.left, p);
    const byCeiling = probeGas(o.limits.maxFeeUgnot, p);
    let gas = PROBE_MAX;
    if (byCeiling < gas) gas = byCeiling;
    if (byAllowance < gas) gas = byAllowance;
    if (byAllowance < PROBE_MIN) {
      throw new StopError("spend-limit", `What is left of the session's allowance (${gnot(b.left)} GNOT) cannot pay for a command.`);
    }
    const run = (g: bigint): Promise<SimResult> =>
      simulateWithReply(o.rpcUrl, unsignedTx(build(func, args, g, feeFor(g, p) || 1n), o.key.pub, sessionAddress), doFetch);
    try {
      try {
        return await run(gas);
      } catch (e) {
        // The probe's own fee counts against the allowance in simulation: try
        // once more with a small probe before calling the allowance spent.
        if (e instanceof WarrenTxError && e.code === "spend-limit" && gas > PROBE_MIN * 4n) return await run(PROBE_MIN * 4n);
        throw e;
      }
    } catch (e) {
      // The simulated tx carries max_deposit = this server's cap, so the chain
      // itself refuses a command that would store more: say whose cap it is.
      if (e instanceof WarrenTxError && e.code === "deposit-cap") throw overCap(e.ugnot);
      throw e;
    }
  }

  function overCap(depositUgnot: bigint | null): WarrenTxError {
    return new WarrenTxError({
      code: "deposit-cap", ...(depositUgnot !== null ? { ugnot: depositUgnot } : {}),
      message: `That command would store ${depositUgnot !== null ? `${gnot(depositUgnot)} GNOT of deposit` : "more deposit than that"}, over this server's cap of ${gnot(o.limits.maxDepositUgnot)} GNOT. Nothing was sent.`,
    });
  }

  async function preview(command: string): Promise<Preview> {
    const b = await budget();
    const p = await price();
    const sim = await simulateAs("Do", [command], b, p);
    const gasWanted = gasFor(sim.gasUsed);
    const fee = feeFor(gasWanted, p) || 1n;
    if (sim.depositUgnot > o.limits.maxDepositUgnot) throw overCap(sim.depositUgnot);
    if (fee > o.limits.maxFeeUgnot) {
      throw new WarrenTxError({ code: "price-spike", action: "retry", message: `That command would cost ${gnot(fee)} GNOT in fees, over this server's cap of ${gnot(o.limits.maxFeeUgnot)} GNOT. Nothing was sent.`, detail: `fee=${fee.toString()}` });
    }
    if (b.left < fee + sim.depositUgnot) {
      throw new StopError("spend-limit", `What is left of the session's allowance (${gnot(b.left)} GNOT) cannot pay for this command (${gnot(fee + sim.depositUgnot)} GNOT).`);
    }
    return { command, reply: sim.reply, gasSimulated: sim.gasUsed, gasWanted, feeUgnot: fee, depositUgnot: sim.depositUgnot, events: sim.events, budget: b };
  }

  async function send(pv: Preview): Promise<Receipt> {
    const { command } = pv;
    const sendWith = async (s: SessionInfo): Promise<Receipt> => {
      const bytes = signTx(build("Do", [command], pv.gasWanted, pv.feeUgnot), o.key, { chainId: o.chainId, accountNumber: s.accountNumber, sequence: s.sequence }, sessionAddress);
      const out = await broadcast(o.rpc, bytes);
      return {
        command, reply: out.returns[0] ?? "", hash: out.hash, height: out.height,
        gasSimulated: pv.gasSimulated, gasWanted: pv.gasWanted, gasUsed: out.gasUsed, feeUgnot: out.feeUgnot ?? pv.feeUgnot, depositUgnot: out.depositUgnot,
      };
    };
    try {
      return await sendWith(pv.budget.session);
    } catch (e) {
      // Out of step (another process used the session): reread it and try once more.
      if (e instanceof WarrenTxError && e.code === "sequence" && e.hash === null) return await sendWith((await budget()).session);
      throw e;
    }
  }

  async function act(command: string): Promise<Receipt> {
    return send(await preview(command));
  }

  async function probe(func: string, args: readonly string[]): Promise<{ gasUsed: bigint; depositUgnot: bigint; reply: string }> {
    const b = await budget();
    const r = await simulateAs(func, args, b, await price());
    return { gasUsed: r.gasUsed, depositUgnot: r.depositUgnot, reply: r.reply };
  }

  return { sessionAddress, master: o.master, budget, preview, send, act, probe };
}
