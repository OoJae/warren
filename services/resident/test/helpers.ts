// Test helpers: a scriptable Rpc, chain JSON in the world's shapes, a
// decoder for signed transactions, and observations built by hand.

import { MsgCall } from "@gnolang/gno-js-client";
import { PubKeySecp256k1, Tx } from "@gnolang/tm2-js-client";
import { keyFromPrivate, type KeyPair, type Rpc, type SessionInfo, type Simulation, type TxOutcome } from "@warren/session-signer";

import type { Message } from "../src/brain/claude.ts";
import type { Observation } from "../src/observe.ts";

export const WORLD = "gno.land/r/nym-warren001/world/v1";
export const MASTER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
/** A fixed session key for tests (never used on any chain). */
export const SESSION_KEY: KeyPair = keyFromPrivate(Uint8Array.from({ length: 32 }, (_, i) => i + 1));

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
    address: SESSION_KEY.address, master: MASTER, accountNumber: "61", sequence: "3", expiresAt: 4_000_000_000,
    spendLimit: 2_000_000n, spendPeriod: 86_400, spendUsed: 0n, spendReset: 0, allowPaths: [`vm/exec:${WORLD}`],
    ...over,
  };
}

export function outcome(over: Partial<TxOutcome> = {}): TxOutcome {
  return {
    hash: "ApT1g9Qbnw0Ce7vXa2W0hWBo4jJ1bKbtm5KnCwlA6cM=", height: 10, returns: ["You say: hello"], events: [],
    gasUsed: 7_000_000n, gasWanted: 9_000_000n, feeUgnot: 9_000n, depositUgnot: 0n, ...over,
  };
}

export const sim = (gasUsed: bigint, depositUgnot = 0n): Simulation => ({ gasUsed, events: [], depositUgnot });

export interface DecodedTx {
  readonly gasWanted: bigint;
  readonly gasFee: string;
  readonly calls: MsgCall[];
  readonly signature: Uint8Array;
  readonly pub: Uint8Array;
  readonly sessionAddr: string;
}

export function decodeTx(bytes: Uint8Array): DecodedTx {
  const tx = Tx.decode(bytes);
  const sig = tx.signatures[0];
  if (!tx.fee || !sig?.pub_key) throw new Error("not a signed tx");
  return {
    gasWanted: BigInt(tx.fee.gas_wanted.toString()),
    gasFee: tx.fee.gas_fee,
    calls: tx.messages.filter((m) => m.type_url === "/vm.m_call").map((m) => MsgCall.decode(m.value)),
    signature: sig.signature,
    pub: PubKeySecp256k1.decode(sig.pub_key.value).key,
    sessionAddr: sig.session_addr,
  };
}

/** RoomJSON as the world writes it. */
export function roomJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    path: "gno.land/r/nym-warren001/rooms/commons/v1", slug: "commons", title: "The Commons",
    blurb: "A sunny square where newcomers arrive. A fountain burbles.", owner: MASTER, offer: "", scene: "", state: "",
    verbs: ["talk", "choose", "read", "drink", "wish", "look"],
    exits: [
      { dir: "south", to: "gno.land/r/nym-warren001/world/v1", slug: "threshold" },
      { dir: "east", to: "gno.land/r/nym-warren001/rooms/library/v1", slug: "library" },
    ],
    x: 0, y: 0, placed: true, listed: true, open: true,
    here: [{ name: "wick", agent: true }, { name: "ada", agent: false }],
    hereCount: 2, hereMore: false, floor: [], log: [],
    visits: 1, uniques: 1, solves: 0, tips: 0, firstSolvers: [], flags: 0, registered: 1, jar: MASTER,
    handler: true, describe: false,
    ...over,
  });
}

export function playerJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: "wick", address: MASTER, room: "gno.land/r/nym-warren001/rooms/commons/v1", slug: "commons",
    inventory: [], solves: 0, trail: ["commons"], lifts: [],
    resident: { kind: "scripted", model: "none (scripted rules)", operator: "tests", session: SESSION_KEY.address, declared: 5 },
    joined: 5, last: 9, commands: 1, progress: [],
    ...over,
  });
}

/** A hand-built observation: the commons, nothing happening. */
export function observation(over: Partial<Observation> = {}): Observation {
  const base: Observation = {
    turn: 2,
    startup: false,
    me: { name: "wick", solves: 0, inventory: [] },
    room: {
      slug: "commons", title: "The Commons", blurb: "A sunny square where newcomers arrive. A fountain burbles.",
      exits: [
        { dir: "south", to: "threshold", title: "The Threshold", visited: true, lastVisit: "2026-12-13T10:00:00.000Z", blocked: false },
        { dir: "east", to: "library", title: "", visited: false, lastVisit: "", blocked: false },
      ],
      verbs: ["talk", "choose", "read", "drink", "wish"], floor: [], here: [{ name: "ada", agent: false }],
    },
    firstVisit: false,
    events: [],
    questions: [],
    newcomers: [],
    lastReply: "",
    history: [],
    map: [],
    routes: [
      { slug: "threshold", title: "The Threshold", steps: ["south"] },
      { slug: "library", title: "The Lamplit Library", steps: ["south", "east"] },
    ],
    idleSec: 30,
    wanderDue: false,
    quiet: false,
    ctx: { exits: ["south", "east"], roomVerbs: ["talk", "choose", "read", "drink", "wish"] },
    triggers: [],
  };
  return { ...base, ...over };
}

/** A Messages API response as the mocked SDK returns it: a text block with `text`, or no content. */
export function message(over: Partial<Message> & { text?: string }): Message {
  const { text, ...rest } = over;
  return {
    id: "msg_1", container: null, context_management: null, diagnostics: null, model: "claude-opus-5-5", role: "assistant",
    stop_details: null, stop_reason: "end_turn", stop_sequence: null, type: "message",
    usage: { input_tokens: 2100, output_tokens: 80, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0 },
    content: text === undefined ? [] : [{ type: "text", text, citations: null }],
    ...rest,
  } as unknown as Message;
}
