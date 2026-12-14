// What the shell knows about playing (docs/design-web.md §3.7, §3.11): the
// play session as the chain reports it, the grant a person chooses, and the
// control surface the lazily loaded play engine hands back. No secrets: keys
// live only in the vault and inside the signers' closures.

import type { GasPrice, MemFileValue, TxOutcome } from "@warren/session-signer/core";
import type { PlayPort, WalletAdapter, WalletKind } from "../wallet/types.ts";

export type SessionWhy = "expired" | "revoked" | "wrong-scope" | "key-lost";

/** The session's numbers as the chain reported them at `readAt`. */
export interface SessionNumbers {
  readonly address: string;
  /** unix seconds, chain time */
  readonly expiresAt: number;
  readonly spendLimit: bigint;
  /** seconds; 0 = never refills */
  readonly spendPeriod: number;
  readonly spendUsed: bigint;
  readonly spendReset: number;
  /** ugnot the session may still spend now */
  readonly left: bigint;
  /** unix seconds (chain time) when spending refills; null when it never does */
  readonly refillsAt: number | null;
  /** chain time when read (unix seconds) */
  readonly chainNow: number;
  /** Date.now() when read */
  readonly readAt: number;
  readonly allowPaths: readonly string[];
}

export type SessionView =
  | { readonly s: "none" }
  | { readonly s: "granting" }
  | { readonly s: "active"; readonly info: SessionNumbers }
  | { readonly s: "stale"; readonly why: SessionWhy; readonly info: SessionNumbers | null }
  | { readonly s: "revoking" };

/** What the person picks in the grant dialog (§3.7: defaults 5 GNOT a day for 7 days). */
export interface GrantChoice {
  readonly spendLimitUgnot: bigint;
  readonly days: number;
}

export const GRANT_DEFAULT: GrantChoice = { spendLimitUgnot: 5_000_000n, days: 7 };
export const GRANT_LIMITS: readonly bigint[] = [1_000_000n, 5_000_000n, 20_000_000n];
export const GRANT_DAYS: readonly number[] = [1, 7, 30];
/** spend_period: the allowance refills daily */
export const SPEND_PERIOD = 86_400;
/** Re-check the session on chain this often while playing (§3.7). */
export const CHECK_EVERY_MS = 60_000;

/** The cost of a transaction before it is signed. */
export interface CostPreview {
  /** fee at the simulated gas × 1.2 + 500k (§4.5) */
  readonly feeUgnot: bigint;
  readonly depositUgnot: bigint;
  readonly bytes: number;
  /** true when the figures are design-core §9.7's, not a simulation (no public key yet) */
  readonly estimate: boolean;
  /**
   * Set when the account holds too little GNOT for this client to join with
   * it (the figures are then the estimate's): what it holds, what it needs,
   * and the part of that its simulation holds back for gas.
   */
  readonly short?: { readonly holdsUgnot: bigint; readonly needsUgnot: bigint; readonly probeUgnot: bigint };
}

/** What a Join (with or without a session grant) answered. */
export interface JoinResult {
  /** Join's output: the welcome and the spawn's look */
  readonly lines: readonly string[];
  /** a session was granted in the same approval */
  readonly granted: boolean;
  /** Adena refused the Join + grant pair and took two approvals (§1.3) */
  readonly twoApprovals: boolean;
}

/** A package the Workshop deploys (docs/design-web.md §1.3). */
export interface DeployPackage {
  readonly path: string;
  readonly name: string;
  readonly files: readonly MemFileValue[];
  /** the storage deposit cap, "<n>ugnot" */
  readonly maxDeposit: string;
}

/** A simulated deploy: what the chain ran, what it would charge and store. */
export interface DeployCost {
  readonly gasUsed: bigint;
  /** at the signer's gas sizing (×1.2 + 500k) and the chain's price */
  readonly feeUgnot: bigint;
  /** taken now where packages deploy at once; 0 where they are parked (taken when enabled) */
  readonly depositUgnot: bigint;
  readonly bytes: number;
  /** the chain's gas price, for the gnokey command's -gas-fee */
  readonly price: GasPrice;
}

/** The engine's handle on one connected wallet (src/play/engine.ts). */
export interface PlayControl {
  readonly wallet: WalletKind;
  readonly adapter: WalletAdapter;
  /** what the command pipeline signs with; its session follows the session state live */
  readonly port: PlayPort;
  readonly master: string;
  readonly grantsSessions: boolean;
  /** ugnot, fresh from the chain; null when the account does not exist yet */
  balance(): Promise<bigint | null>;
  /** The simulated cost of joining as `name` (plus the session grant when `grant` is set). */
  previewJoin(name: string, grant: GrantChoice | null): Promise<CostPreview>;
  /** Join, and grant a play session in the same approval when `grant` is set. */
  join(name: string, grant: GrantChoice | null): Promise<JoinResult>;
  /** Grant a new play session (one approval); an old one of this world is revoked in the same approval. */
  grant(choice: GrantChoice): Promise<void>;
  /** Revoke this world's play sessions on chain (one approval: this browser's and any whose key is lost) and forget the key. */
  revoke(): Promise<void>;
  /** Live sessions of this world's scope on chain that this browser holds no key for (0 when it cannot tell). */
  orphans(): Promise<number>;
  /** Re-read the session from the chain (also after any session error). */
  refresh(): Promise<SessionView>;
  /** Play with one approval per command (§4.9). */
  useWalletMode(): void;
  /** Try a session again from wallet mode. */
  useSessionMode(): void;
  /** Any world call signed by the main key (Tip, Dig, Leave…): simulated first, then the wallet's approval. */
  masterCall(func: string, args: readonly string[], send?: string, memo?: string, maxDeposit?: string): Promise<TxOutcome>;
  /**
   * Simulate deploying a package as the main key: gas and deposit. null when
   * this wallet sizes it itself (Adena: the chain simulates code only for a
   * signed transaction, and the page cannot sign for Adena).
   */
  previewDeploy(pkg: DeployPackage): Promise<DeployCost | null>;
  /** Deploy a package signed by the main key (one approval in Adena). */
  deploy(pkg: DeployPackage): Promise<TxOutcome>;
  /** Leave the Warren; with a session, it is revoked in the same approval. */
  leave(): Promise<readonly string[]>;
  /**
   * Stop playing here. Without `revoke` the session stays valid on chain and
   * its key stays in this browser (to resume, or to revoke later). With it,
   * the key is forgotten only once the revoke landed.
   */
  disconnect(revoke: boolean): Promise<void>;
  /** The burner's 24 words (burner only). */
  burnerWords?(): Promise<string>;
  /** Delete the burner key from this browser (burner only). */
  forgetBurner?(): Promise<void>;
}

/** Callbacks from the engine into the shell. */
export interface PlayHooks {
  onSession(v: SessionView): void;
  /** Adena switched account or network. */
  onWalletChange(kind: "account" | "network", value: string): void;
}
