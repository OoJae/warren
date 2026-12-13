// The wallet adapter contract (docs/design-web.md §3.6) and the signer port
// the command pipeline talks to. Adena, the burner, the session signer and
// the dev mock all plug in here.

import type { AdenaMessage, Simulation, TxOutcome } from "@warren/session-signer/core";
import type { Network } from "../config/networks.ts";

export interface MasterAccount {
  readonly address: string;
  /** base64 of the raw 33-byte key; null until the account has signed (or the wallet will not say) */
  readonly pubKeyB64: string | null;
  /** ugnot */
  readonly balance: bigint;
  readonly chainId: string;
}

export type WalletKind = "adena" | "burner" | "mock";

export interface WalletAdapter {
  readonly kind: WalletKind;
  /** adena: true; burner and mock: false (they are the master) */
  readonly grantsSessions: boolean;
  /** adena: AddEstablish (+ GetNetwork, SwitchNetwork/AddNetwork, GetAccount) */
  connect(net: Network): Promise<MasterAccount>;
  account(): Promise<MasterAccount>;
  /** One transaction. adena: one approval; burner and mock: silent */
  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome>;
  onChange(cb: (e: { kind: "account" | "network"; value: string }) => void): () => void;
  /** forgets local state; never revokes by itself */
  disconnect(): Promise<void>;
}

/**
 * Signs one world call. "session": a session key, no approval. "master": the
 * wallet itself (Adena asks each time; a burner or the mock is silent).
 * Every method throws WarrenTxError on failure.
 */
export interface CommandSigner {
  readonly route: "session" | "master";
  /** shown in receipts and errors: "session key", "Adena", "burner", "mock wallet" */
  readonly label: string;
  /** true when every send asks the person (an Adena approval) */
  readonly asks: boolean;
  /** Free: never broadcast. `probe` is the gas a simulation may burn (signers may size it themselves). */
  simulate(msg: AdenaMessage, probe: bigint): Promise<Simulation>;
  /**
   * Sign and broadcast. The signer sizes gas from `sim` (§4.5) and owns its
   * retries: once after running out of gas in a block, after a stale
   * sequence, after a low fee. A command is never re-sent blindly.
   */
  send(msg: AdenaMessage, sim: Simulation, memo: string): Promise<TxOutcome>;
}

/** How the client is playing. */
export type PlayMode = "session" | "wallet" | "burner" | "mock";

/** What the command pipeline needs from whoever is playing. */
export interface PlayPort {
  readonly mode: PlayMode;
  readonly master: string;
  /**
   * The session signer while a valid session exists, else null. In "session"
   * mode a null session means it lapsed: commands wait for a renewal instead
   * of falling back to one approval each.
   */
  readonly session: CommandSigner | null;
  readonly wallet: CommandSigner;
  /** Allowance left on the session, in ugnot; null when not limited. */
  allowanceLeft(): bigint | null;
  /**
   * A sent tx by hash: its outcome once committed, null while unknown; a tx
   * that landed and failed throws its mapped error (with `hash`). Used to
   * follow a command that left the page unconfirmed (§4.6). Absent: the
   * client cannot look (the dev mock).
   */
  lookup?(hash: string): Promise<TxOutcome | null>;
}
