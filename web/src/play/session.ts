// The session manager (docs/design-web.md §3.7): finds this browser's play
// session for (chain, master) in the vault, checks it against the chain,
// grants and renews it with one approval of the master wallet, revokes it,
// and hands the command pipeline a signer while it is valid.

import {
  type AdenaMessage, type KeyPair, type MasterSigner, type SessionInfo, type SessionSigner, type TxOutcome, type Vault,
  type VaultGrant, type VaultMeta, WarrenTxError, allowanceLeft, callMessage, grantMessage, pubKeyFromBase64, revokeMessage,
} from "@warren/session-signer";
import type { CommandSigner } from "../wallet/types.ts";
import { type GrantChoice, type SessionNumbers, type SessionView, SPEND_PERIOD } from "../session/types.ts";

/** A session this close to its expiry counts as expired. */
const EXPIRY_MARGIN_S = 60;

export interface SessionDeps {
  readonly chainId: string;
  readonly worldPath: string;
  readonly master: string;
  readonly rpc: {
    status(): Promise<{ readonly chainId: string; readonly height: number; readonly time: number }>;
    session(master: string, session: string): Promise<SessionInfo | null>;
    /** Every session of `master` on chain (with public keys): to revoke ones whose key this browser lost. */
    sessions?(master: string): Promise<SessionInfo[]>;
  };
  readonly vault: Pick<Vault, "loadSession" | "saveSession" | "remove">;
  /** signs grants and revokes: Adena (one approval) or a local master key */
  readonly wallet: MasterSigner;
  readonly newKey: () => KeyPair;
  readonly makeSigner: (key: KeyPair) => SessionSigner;
  readonly onView: (v: SessionView) => void;
  readonly now?: () => number;
}

export interface SessionManager {
  view(): SessionView;
  /** the pipeline's signer while the session is active */
  signer(): CommandSigner | null;
  allowanceLeft(): bigint | null;
  /** Load the vault's key and check it on chain. */
  restore(): Promise<SessionView>;
  /** Re-read the session's numbers (after each command and every minute). */
  refresh(): Promise<SessionView>;
  /**
   * The messages of a grant: [before…, revoke old (if it still exists), create new].
   * `send` signs them with the wallet in one approval, then keeps the key.
   */
  grant(choice: GrantChoice, before?: readonly AdenaMessage[], memo?: string): Promise<TxOutcome>;
  /**
   * Revoke on chain (one approval), then forget the key; with `extra`
   * messages first (Leave). Every session of this world's scope goes in the
   * same approval, including ones whose key is lost (another browser, a
   * grant that landed after its page closed).
   */
  revoke(extra?: readonly AdenaMessage[], memo?: string): Promise<TxOutcome | null>;
  /** How many live sessions of this world's scope the chain holds that this browser has no key for. */
  orphans(): Promise<number>;
  /** Forget the key without touching the chain. */
  forget(): Promise<void>;
  /** A command failed: session errors make the state stale and trigger a re-check. */
  noteError(e: WarrenTxError): void;
  /** the revoke message for the current key, if there is one */
  revokeMessage(): AdenaMessage | null;
  /** the grant message for a fresh key, and the key */
  draft(choice: GrantChoice, chainNow: number): { msg: AdenaMessage; key: KeyPair; expiresAt: number };
}

export function numbersOf(info: SessionInfo, chainNow: number, readAt: number): SessionNumbers {
  return {
    address: info.address,
    expiresAt: info.expiresAt,
    spendLimit: info.spendLimit,
    spendPeriod: info.spendPeriod,
    spendUsed: info.spendUsed,
    spendReset: info.spendReset,
    left: allowanceLeft(info, chainNow),
    refillsAt: info.spendPeriod > 0 ? info.spendReset + info.spendPeriod : null,
    chainNow,
    readAt,
    allowPaths: info.allowPaths,
  };
}

/** Why a session found on chain cannot be used, or null. */
export function staleWhy(info: SessionInfo, worldPath: string, chainNow: number): "expired" | "wrong-scope" | null {
  if (info.allowPaths.length !== 1 || info.allowPaths[0] !== `vm/exec:${worldPath}`) return "wrong-scope";
  if (info.expiresAt > 0 && info.expiresAt <= chainNow + EXPIRY_MARGIN_S) return "expired";
  return null;
}

/** A session signer as the pipeline's CommandSigner: world calls only, no approvals. */
export function sessionCommandSigner(s: SessionSigner, worldPath: string): CommandSigner {
  const call = (msg: AdenaMessage): { func: string; args: readonly string[] } => {
    if (msg.type !== "/vm.m_call" || msg.value.pkg_path !== worldPath || msg.value.caller !== s.master || msg.value.send !== "") {
      throw new WarrenTxError({ code: "not-allowed", action: "sign-master", message: "Your session only sends commands to the Warren world." });
    }
    return { func: msg.value.func, args: msg.value.args };
  };
  return {
    route: "session",
    label: "session key",
    asks: false,
    simulate: (msg) => { const c = call(msg); return s.simulate(c.func, c.args); },
    send: (msg, sim) => { const c = call(msg); return s.send(c.func, c.args, sim); },
  };
}

/**
 * Where a grant's key waits while the grant is out for approval: kept before
 * it is sent, so a grant that lands after a timeout, a closed tab or a lost
 * answer still has its key (WS-6), and settled on the next restore.
 */
export const pendingSlot = (master: string): string => `${master}~pending`;

export function createSessionManager(d: SessionDeps): SessionManager {
  const now = d.now ?? Date.now;
  const mainId = `session:${d.chainId}:${d.master}` as const;
  const pendingId = `session:${d.chainId}:${pendingSlot(d.master)}` as const;
  const scope = `vm/exec:${d.worldPath}`;
  const ours = (i: SessionInfo): boolean => i.master === d.master && i.allowPaths.length === 1 && i.allowPaths[0] === scope;
  let view: SessionView = { s: "none" };
  let current: { key: KeyPair; signer: SessionSigner; cmd: CommandSigner } | null = null;
  // the key in the vault (even when its session is stale), for revoking
  let stored: { key: KeyPair; meta: VaultMeta } | null = null;
  let checking: Promise<SessionView> | null = null;

  const set = (v: SessionView): SessionView => {
    view = v;
    d.onView(v);
    return v;
  };

  async function chainNow(): Promise<number> {
    const st = await d.rpc.status();
    if (st.chainId !== d.chainId) {
      throw new WarrenTxError({ code: "not-connected", action: "reconnect", message: `This node is on ${st.chainId}, not ${d.chainId}.` });
    }
    return st.time;
  }

  /** Check `key`'s session on chain and settle the state. */
  async function check(key: KeyPair): Promise<SessionView> {
    const [info, t] = await Promise.all([d.rpc.session(d.master, key.address), chainNow()]);
    if (!info || info.master !== d.master) {
      current = null;
      stored = null;
      await d.vault.remove(mainId);
      return set({ s: "stale", why: "revoked", info: null });
    }
    const why = staleWhy(info, d.worldPath, t);
    const nums = numbersOf(info, t, now());
    if (why === "wrong-scope") {
      current = null;
      stored = null;
      await d.vault.remove(mainId);
      return set({ s: "stale", why, info: nums });
    }
    if (why === "expired") {
      current = null;
      return set({ s: "stale", why, info: nums });
    }
    if (!current || current.key.address !== key.address) {
      const signer = d.makeSigner(key);
      current = { key, signer, cmd: sessionCommandSigner(signer, d.worldPath) };
    }
    return set({ s: "active", info: nums });
  }

  /** A grant left pending by an earlier page: keep its key if the chain has its session, else drop it. */
  async function settlePending(): Promise<void> {
    let p: { key: KeyPair; meta: VaultMeta } | null;
    try {
      p = await d.vault.loadSession(d.chainId, pendingSlot(d.master));
    } catch {
      await d.vault.remove(pendingId).catch(() => undefined);
      return;
    }
    if (!p) return;
    const info = await d.rpc.session(d.master, p.key.address);
    if (info && info.master === d.master) {
      await d.vault.saveSession(d.chainId, d.master, p.key, p.meta.grant);
    }
    await d.vault.remove(pendingId);
  }

  async function restore(): Promise<SessionView> {
    let got: { key: KeyPair; meta: VaultMeta } | null;
    await settlePending().catch(() => undefined);
    try {
      got = await d.vault.loadSession(d.chainId, d.master);
    } catch {
      // unreadable (another browser profile's key, a wiped wrapping key): it is lost
      await d.vault.remove(mainId).catch(() => undefined);
      return set({ s: "stale", why: "key-lost", info: null });
    }
    if (!got) {
      stored = null;
      current = null;
      return set({ s: "none" });
    }
    stored = got;
    return check(got.key);
  }

  function refresh(): Promise<SessionView> {
    if (checking) return checking;
    const key = current?.key ?? stored?.key ?? null;
    if (!key) return Promise.resolve(view);
    checking = check(key).finally(() => { checking = null; });
    return checking;
  }

  function draft(choice: GrantChoice, t: number): { msg: AdenaMessage; key: KeyPair; expiresAt: number } {
    const key = d.newKey();
    const expiresAt = t + Math.round(choice.days * 86_400);
    const msg = grantMessage({
      master: d.master, sessionPub: key.pub, worldPath: d.worldPath,
      spendLimitUgnot: choice.spendLimitUgnot, spendPeriodSec: SPEND_PERIOD, expiresAt,
    });
    return { msg, key, expiresAt };
  }

  async function grant(choice: GrantChoice, before: readonly AdenaMessage[] = [], memo = "warren: grant a play session"): Promise<TxOutcome> {
    const prev = view;
    set({ s: "granting" });
    try {
      const t = await chainNow();
      const { msg, key, expiresAt } = draft(choice, t);
      const msgs: AdenaMessage[] = [...before];
      // Renew: revoke this world's old sessions in the same approval (this browser's, and any whose key is lost).
      msgs.push(...(await revokesOfWorld()));
      msgs.push(msg);
      const g: VaultGrant = { expiresAt, spendLimit: `${choice.spendLimitUgnot.toString()}ugnot`, spendPeriod: SPEND_PERIOD, allowPaths: [scope] };
      // The key is kept aside before the wallet sees the grant: if the answer is lost, the grant may still land.
      await d.vault.saveSession(d.chainId, pendingSlot(d.master), key, g);
      let out: TxOutcome;
      try {
        out = await d.wallet.send(msgs, memo);
      } catch (e) {
        // never sent, refused or declined: the pending key is nobody's. Unconfirmed: keep it for the next restore.
        if (!(e instanceof WarrenTxError) || (e.code !== "unconfirmed" && e.code !== "timeout")) await d.vault.remove(pendingId).catch(() => undefined);
        throw e;
      }
      // The chain has it: it becomes this browser's session (a declined approval left the old key as it was).
      const meta = await d.vault.saveSession(d.chainId, d.master, key, g);
      await d.vault.remove(pendingId).catch(() => undefined);
      stored = { key, meta };
      current = null;
      await check(key);
      return out;
    } catch (e) {
      set(prev.s === "granting" ? { s: "none" } : prev);
      throw e;
    }
  }

  /** Revoke messages for every live session of this world's scope: this browser's key, and any the chain knows whose key is lost. */
  async function revokesOfWorld(): Promise<AdenaMessage[]> {
    const out: AdenaMessage[] = [];
    const seen = new Set<string>();
    const key = current?.key ?? stored?.key ?? null;
    if (key && (await d.rpc.session(d.master, key.address)) !== null) {
      out.push(revokeMessage(d.master, key.pub));
      seen.add(key.address);
    }
    for (const i of await listOurs()) {
      if (seen.has(i.address) || i.pubKeyB64 === undefined) continue;
      try {
        out.push(revokeMessage(d.master, pubKeyFromBase64(i.pubKeyB64)));
        seen.add(i.address);
      } catch {
        // a key the chain reports in a form we cannot read: leave it to expire
      }
    }
    return out;
  }

  async function listOurs(): Promise<SessionInfo[]> {
    if (!d.rpc.sessions) return [];
    return (await d.rpc.sessions(d.master)).filter(ours);
  }

  async function orphans(): Promise<number> {
    const mine = current?.key.address ?? stored?.key.address ?? null;
    return (await listOurs()).filter((i) => i.address !== mine).length;
  }

  async function revoke(extra: readonly AdenaMessage[] = [], memo = "warren: revoke the play session"): Promise<TxOutcome | null> {
    const prev = view;
    set({ s: "revoking" });
    try {
      const msgs: AdenaMessage[] = [...extra, ...(await revokesOfWorld())];
      const out = msgs.length > 0 ? await d.wallet.send(msgs, memo) : null;
      await forget();
      return out;
    } catch (e) {
      set(prev);
      throw e;
    }
  }

  async function forget(): Promise<void> {
    current = null;
    stored = null;
    await d.vault.remove(mainId);
    set({ s: "none" });
  }

  function noteError(e: WarrenTxError): void {
    if (e.code === "session-expired" || e.code === "session-missing" || e.code === "spend-limit" || e.code === "not-allowed") {
      if (e.code === "session-expired" && view.s === "active") set({ s: "stale", why: "expired", info: view.info });
      void refresh().catch(() => undefined);
    }
  }

  return {
    view: () => view,
    signer: () => (view.s === "active" ? current?.cmd ?? null : null),
    allowanceLeft: () => {
      if (view.s !== "active") return null;
      const i = view.info;
      // the allowance refills once its period has passed (chain time, advanced by the wall clock)
      const t = i.chainNow + Math.floor((now() - i.readAt) / 1000);
      return i.refillsAt !== null && t >= i.refillsAt ? i.spendLimit : i.left;
    },
    restore,
    refresh,
    grant,
    revoke,
    orphans,
    forget,
    noteError,
    revokeMessage: () => {
      const key = current?.key ?? stored?.key ?? null;
      return key ? revokeMessage(d.master, key.pub) : null;
    },
    draft,
  };
}

/** A Join message, for the grant's `before`. */
export function joinMessage(master: string, worldPath: string, name: string): AdenaMessage {
  return callMessage(master, worldPath, "Join", [name]);
}
