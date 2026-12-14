// Helpers for the guest pass suite against a local gnodev (chain id "dev").
// gnodev's public test1 key funds each test's treasury and pushes blocks:
// gnodev makes a block only when a transaction arrives, so chain time (and
// with it session expiry) stands still unless something is sent.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tx } from "@gnolang/tm2-js-client";
import {
  createRpc, keyFromMnemonic, newSessionKey, normalizeTxHash, sessionSigner, WarrenTxError,
  type KeyPair, type Rpc, type SessionSigner, type TxOutcome,
} from "@warren/session-signer";
import { liveChain, type Chain } from "../../src/chain.ts";
import { GUEST_MEMO } from "../../src/codes.ts";
import { defaultConfig, Pool, type PoolConfig } from "../../src/pool.ts";
import { createSponsorFile, readSponsor, type Sponsor } from "../../src/sponsor.ts";
import { fileStore, type Store } from "../../src/store.ts";
import { poolSigner, sendMsg, signRaw, type PoolMsg, type PoolSigner } from "../../src/tx.ts";

export const RPC = process.env["WARREN_RPC"] ?? "";
export const WORLD = "gno.land/r/nym-warren001/world/v1";
export const CHAIN_ID = "dev";
// gnodev's public test1 key: local dev chains only.
const TEST1 = "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";

export function isLocalRpc(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/u.test(url);
}

export const rpc: Rpc = createRpc(RPC === "" ? "http://127.0.0.1:1" : RPC, { retryDelaysMs: [300, 600] });

let test1: Promise<{ key: KeyPair; signer: PoolSigner }> | null = null;
function test1Signer(): Promise<{ key: KeyPair; signer: PoolSigner }> {
  test1 ??= keyFromMnemonic(TEST1, 0).then((key) => ({ key, signer: poolSigner(rpc, CHAIN_ID, key) }));
  return test1;
}

/** gnodev's test1 key: an account that exists on chain. */
export async function test1Key(): Promise<KeyPair> {
  return (await test1Signer()).key;
}

/** test1 sends ugnot (one signer, so its sends never race). */
export async function fund(to: string, ugnot: bigint): Promise<void> {
  const { key, signer } = await test1Signer();
  await signer.send([sendMsg(key.address, to, ugnot)], "guestpass test: fund");
}

/** One block, so chain time moves. */
export async function tick(): Promise<void> {
  await fund(newSessionKey().address, 1n);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Pushes blocks until chain time passes `t` (unix seconds). */
export async function chainPast(t: number): Promise<void> {
  for (;;) {
    await tick();
    if ((await rpc.status()).time > t) return;
    await sleep(1000);
  }
}

export interface TestPool {
  readonly dir: string;
  readonly sponsor: Sponsor;
  readonly chain: Chain;
  readonly store: Store;
  readonly pool: Pool;
  readonly funded: bigint;
  readonly logs: string[];
  close(): Promise<void>;
}

/**
 * A pool on a fresh sponsor, its treasury funded by test1. The watcher-lag
 * check is off unless `over` turns it on (most blocks run no watcher).
 * `wrap` may stand between the pool and the chain (to stage a race).
 */
export async function testPool(over: Partial<PoolConfig>, fundUgnot: bigint, wrap: (c: Chain) => Chain = (c) => c): Promise<TestPool> {
  const dir = await mkdtemp(join(tmpdir(), "guestpass-int-"));
  await createSponsorFile(join(dir, "sponsor.mnemonic"));
  const sponsor = await readSponsor(join(dir, "sponsor.mnemonic"));
  const chain = wrap(liveChain(RPC, CHAIN_ID, WORLD, rpc));
  const store = fileStore(join(dir, "state.json"));
  await store.lock();
  const logs: string[] = [];
  const cfg: PoolConfig = { ...defaultConfig(over.kind ?? "full"), maxWatchLag: 0, ...over };
  const pool = await Pool.open(chain, sponsor, store, cfg, (l) => { logs.push(l); });
  await fund(sponsor.treasury.address, fundUgnot);
  return {
    dir, sponsor, chain, store, pool, funded: fundUgnot, logs,
    close: async () => {
      await store.unlock();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export const FULL = [
  "look", "talk to warden", "2", "'Off to find my star.", "s", "e", "read riddle", "answer star", "w", "w", "assemble lens", "e", "e",
  "read atlas", "u", "dial BEARING on telescope", "examine chart",
];
export const STAGED_REST = ["look", "read atlas", "u", "dial BEARING on telescope", "examine chart"];

export interface Row {
  readonly cmd: string;
  readonly gasUsed: number;
  readonly fee: number;
  readonly deposit: number;
  readonly hash: string;
}

export function guestSigner(master: string, key: KeyPair): SessionSigner {
  return sessionSigner(rpc, CHAIN_ID, master, WORLD, key, { memo: GUEST_MEMO });
}

/** Plays commands with a session signer as the web client does: simulate, then send. */
export async function play(ss: SessionSigner, cmds: readonly string[]): Promise<{ rows: Row[]; replies: string[] }> {
  const rows: Row[] = [];
  const replies: string[] = [];
  let bearing = "";
  for (const c0 of cmds) {
    const c = c0.replace("BEARING", bearing);
    const out: TxOutcome = await ss.send("Do", [c], await ss.simulate("Do", [c]));
    const reply = out.returns[0] ?? "";
    if (c === "read atlas") bearing = /bearing (\d{4})/u.exec(reply)?.[1] ?? "";
    replies.push(reply);
    rows.push({ cmd: c, gasUsed: Number(out.gasUsed ?? 0n), fee: Number(out.feeUgnot ?? 0n), deposit: Number(out.depositUgnot), hash: out.hash });
  }
  return { rows, replies };
}

/** The refusal a promise ends in, or "" if it succeeded. */
export async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "";
  } catch (e) {
    if (e instanceof WarrenTxError) return `${e.code}: ${e.message} ${e.detail}`;
    return e instanceof Error ? e.message : String(e);
  }
}

/** A transaction signed by hand with a session key: what a pass holder can send without any client. */
export function handSigned(
  key: KeyPair, acct: { accountNumber: string; sequence: string }, msgs: readonly PoolMsg[], feeUgnot: bigint, gasWanted: bigint,
): Promise<Uint8Array> {
  return Promise.resolve().then(() => signRaw({ msgs, gasWanted, feeUgnot, memo: "" }, key, CHAIN_ID, acct, key.address));
}

/** A world call with a max_deposit the holder chose (the client always sends 500000ugnot). */
export function callWith(master: string, func: string, args: readonly string[], maxDeposit: string, send = ""): PoolMsg {
  return { type: "/vm.m_call", value: { caller: master, send, max_deposit: maxDeposit, pkg_path: WORLD, func, args: [...args] } };
}

/** The memo of a committed transaction. */
export async function memoOf(hashB64: string): Promise<string> {
  const res = await fetch(RPC, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tx", params: { hash: normalizeTxHash(hashB64) } }),
  });
  const body = (await res.json()) as { result?: { tx?: string } };
  return Tx.decode(Buffer.from(body.result?.tx ?? "", "base64")).memo;
}
