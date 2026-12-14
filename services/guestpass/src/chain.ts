// What the pool needs from a chain, behind an interface so the pool's rules
// can be tested without one. `liveChain` is the real thing, over
// @warren/session-signer's RPC client.

import { createRpc, parseGnoResults, type KeyPair, type Rpc, type SessionInfo, type TxOutcome } from "@warren/session-signer";
import { poolSigner, type PoolMsg, type PoolSigner } from "./tx.ts";

export interface PlayerBrief {
  readonly name: string;
  readonly at: string;
  readonly commands: number;
  readonly solves: number;
  /** The kinds of the items the player holds. */
  readonly items: readonly string[];
}

export interface Chain {
  readonly chainId: string;
  readonly world: string;
  /** Latest block: height and time (unix seconds). Session expiry is in chain time. */
  status(): Promise<{ readonly height: number; readonly time: number }>;
  /** ugnot; 0 for an address the chain has never seen. */
  balance(address: string): Promise<bigint>;
  /** Whether the chain has an account at this address (it has received coins or signed). */
  exists(address: string): Promise<boolean>;
  sessions(master: string): Promise<readonly SessionInfo[]>;
  player(address: string): Promise<PlayerBrief | null>;
  /** Sign `msgs` with `key` as one transaction and broadcast it. */
  send(key: KeyPair, msgs: readonly PoolMsg[], memo: string): Promise<TxOutcome>;
}

interface PlayerJson {
  name?: string;
  slug?: string;
  commands?: number;
  solves?: number;
  inventory?: { kind?: string }[];
}

export function liveChain(rpcUrl: string, chainId: string, world: string, rpc: Rpc = createRpc(rpcUrl)): Chain {
  const signers = new Map<string, PoolSigner>();
  const signerFor = (key: KeyPair): PoolSigner => {
    let s = signers.get(key.address);
    if (!s) {
      s = poolSigner(rpc, chainId, key);
      signers.set(key.address, s);
    }
    return s;
  };
  return {
    chainId,
    world,
    async status() {
      const s = await rpc.status();
      if (s.chainId !== chainId) throw new Error(`the node at ${rpcUrl} is on ${s.chainId}, not ${chainId}`);
      return { height: s.height, time: s.time };
    },
    async balance(address) {
      return (await rpc.account(address))?.ugnot ?? 0n;
    },
    async exists(address) {
      return (await rpc.account(address)) !== null;
    },
    sessions: (master) => rpc.sessions(master),
    async player(address) {
      const { data } = await rpc.abciQuery("vm/qeval", new TextEncoder().encode(`${world}.PlayerJSON(${JSON.stringify(address)})`));
      const raw = parseGnoResults(data)[0] ?? "null";
      const p = JSON.parse(raw) as PlayerJson | null;
      if (p === null) return null;
      const items = (p.inventory ?? []).map((it) => it.kind ?? "");
      return { name: p.name ?? "", at: p.slug ?? "", commands: p.commands ?? 0, solves: p.solves ?? 0, items };
    },
    send: (key, msgs, memo) => signerFor(key).send(msgs, memo),
  };
}
