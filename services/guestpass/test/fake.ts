// A chain in memory, enough for the pool's rules: balances, sessions (with
// the 16-per-account limit, and the refusal of a session key whose address
// is an account already), players, and the messages the pool sends.
// Every transaction costs a flat fee; Join stores 250,000 ugnot of deposit
// and Leave refunds 230,000 of it, so a cycle burns something, as on chain.

import { addressFromPubKey, fromBase64, type KeyPair, type SessionInfo, type TxOutcome } from "@warren/session-signer";
import type { Chain, PlayerBrief } from "../src/chain.ts";
import { STAGES } from "../src/pool.ts";
import type { PoolMsg } from "../src/tx.ts";

export const FEE = 2_000n;
export const JOIN_DEPOSIT = 250_000n;
export const LEAVE_REFUND = 230_000n;

export class FakeChain implements Chain {
  readonly chainId = "dev";
  readonly world = "gno.land/r/nym-warren001/world/v1";
  height = 100;
  time = 1_800_000_000;
  readonly balances = new Map<string, bigint>();
  readonly sessionsOf = new Map<string, SessionInfo[]>();
  readonly players = new Map<string, PlayerBrief & { staged: number }>();
  readonly sent: { from: string; types: string[]; memo: string }[] = [];
  /** set to make the next send fail with this message */
  failNext = "";

  status(): Promise<{ height: number; time: number }> {
    return Promise.resolve({ height: this.height, time: this.time });
  }

  balance(a: string): Promise<bigint> {
    return Promise.resolve(this.balances.get(a) ?? 0n);
  }

  exists(a: string): Promise<boolean> {
    return Promise.resolve(this.balances.has(a));
  }

  sessions(master: string): Promise<readonly SessionInfo[]> {
    return Promise.resolve([...(this.sessionsOf.get(master) ?? [])]);
  }

  player(a: string): Promise<PlayerBrief | null> {
    const p = this.players.get(a);
    return Promise.resolve(p ? { name: p.name, at: p.at, commands: p.commands, solves: p.solves, items: [...p.items] } : null);
  }

  private take(a: string, u: bigint): void {
    const b = this.balances.get(a) ?? 0n;
    if (b < u) throw new Error(`insufficient funds: ${a} has ${b.toString()}, needs ${u.toString()}`);
    this.balances.set(a, b - u);
  }

  private give(a: string, u: bigint): void {
    this.balances.set(a, (this.balances.get(a) ?? 0n) + u);
  }

  /** A session as if a guest had spent `used` of it. */
  spend(master: string, session: string, used: bigint): void {
    const s = this.sessionsOf.get(master)?.find((x) => x.address === session);
    if (!s) throw new Error("no such session");
    this.take(master, used);
    const list = (this.sessionsOf.get(master) ?? []).map((x) => (x.address === session ? { ...x, spendUsed: x.spendUsed + used } : x));
    this.sessionsOf.set(master, list);
  }

  send(key: KeyPair, msgs: readonly PoolMsg[], memo: string): Promise<TxOutcome> {
    if (this.failNext !== "") {
      const m = this.failNext;
      this.failNext = "";
      return Promise.reject(new Error(m));
    }
    const from = key.address;
    // All or nothing, like a transaction: work on copies.
    const balances = new Map(this.balances);
    const sessions = new Map([...this.sessionsOf].map(([k, v]) => [k, [...v]]));
    const players = new Map(this.players);
    try {
      this.take(from, FEE);
      for (const m of msgs) {
        switch (m.type) {
          case "/bank.MsgSend": {
            const u = BigInt(m.value.amount.replace("ugnot", ""));
            this.take(from, u);
            this.give(m.value.to_address, u);
            break;
          }
          case "/auth.m_revoke_all_sessions":
            this.sessionsOf.set(from, []);
            break;
          case "/auth.m_revoke_session": {
            const pub = fromBase64(m.value.session_key.value).subarray(2);
            const addr = addressFromPubKey(pub);
            this.sessionsOf.set(from, (this.sessionsOf.get(from) ?? []).filter((s) => s.address !== addr));
            break;
          }
          case "/auth.m_create_session": {
            const list = this.sessionsOf.get(from) ?? [];
            if (list.length >= 16) throw new Error("too many sessions: count=16, max=16");
            const pub = fromBase64(m.value.session_key.value).subarray(2);
            if (this.balances.has(addressFromPubKey(pub))) throw new Error("session key address collides with existing account");
            list.push({
              address: addressFromPubKey(pub), master: from, accountNumber: "1", sequence: "0", expiresAt: Number(m.value.expires_at),
              spendLimit: BigInt(m.value.spend_limit.replace("ugnot", "")), spendPeriod: 0, spendUsed: 0n, spendReset: this.time,
              allowPaths: [...m.value.allow_paths], pubKeyB64: Buffer.from(pub).toString("base64"),
            });
            this.sessionsOf.set(from, list);
            break;
          }
          case "/vm.m_call": {
            const v = m.value;
            if (v.func === "Join") {
              if (this.players.has(from)) throw new Error("this account has already joined");
              if ([...this.players.values()].some((p) => p.name === v.args[0])) throw new Error(`the name ${v.args[0] ?? ""} is taken`);
              this.take(from, JOIN_DEPOSIT);
              this.players.set(from, { name: v.args[0] ?? "", at: "commons", commands: 0, solves: 0, items: [], staged: 0 });
            } else if (v.func === "Leave") {
              if (!this.players.delete(from)) throw new Error("not a player");
              this.give(from, LEAVE_REFUND);
            } else if (v.func === "Do") {
              const p = this.players.get(from);
              if (!p) throw new Error("not a player");
              const staged = p.staged + 1;
              const done = staged === STAGES.staged.commands.length;
              this.players.set(from, { ...p, staged, commands: p.commands + 1, at: done ? "library" : p.at, items: done ? ["feather", "lens"] : p.items });
            }
            break;
          }
          default:
            throw new Error(`unexpected ${m.type}`);
        }
      }
    } catch (e) {
      this.balances.clear();
      for (const [k, v] of balances) this.balances.set(k, v);
      this.sessionsOf.clear();
      for (const [k, v] of sessions) this.sessionsOf.set(k, v);
      this.players.clear();
      for (const [k, v] of players) this.players.set(k, v);
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
    this.height++;
    this.time += 5;
    this.sent.push({ from, types: msgs.map((m) => (m.type === "/vm.m_call" ? `${m.type}:${m.value.func}` : m.type)), memo });
    return Promise.resolve({
      hash: `tx${String(this.height)}`, height: this.height, returns: [], events: [], gasUsed: 1_000_000n, gasWanted: 2_000_000n, feeUgnot: FEE, depositUgnot: 0n,
    });
  }
}
