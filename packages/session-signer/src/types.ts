// Shapes shared by the web client, the wallet adapters and the signer
// (docs/design-web.md §4.1). Every adapter speaks Adena's message format, so
// the session signer, the burner, the e2e mock and Adena share one shape.

/** A secp256k1 public key as Adena takes it: base64 of PubKeySecp256k1{key: 33 bytes}. */
export interface AdenaKey {
  readonly type_url: "/tm.PubKeySecp256k1";
  readonly value: string;
}

export interface CallValue {
  readonly caller: string;
  /** "" or "<n>ugnot"; never [] (the node rejects non-canonical coins). */
  readonly send: string;
  /** Always set by Warren (design-core §9.7, Known costs). */
  readonly max_deposit: string;
  readonly pkg_path: string;
  readonly func: string;
  readonly args: readonly string[];
}

export interface CreateSessionValue {
  readonly creator: string;
  readonly session_key: AdenaKey;
  /** int64 fields travel as decimal strings. */
  readonly expires_at: string;
  readonly allow_paths: readonly string[];
  readonly spend_limit: string;
  readonly spend_period: string;
}

export interface RevokeSessionValue {
  readonly creator: string;
  readonly session_key: AdenaKey;
}

export interface MemFileValue {
  readonly name: string;
  readonly body: string;
}

/** A package as MsgAddPackage carries it. `type` and `info` stay unset: the keeper stamps the type itself. */
export interface MemPackageValue {
  readonly name: string;
  readonly path: string;
  readonly files: readonly MemFileValue[];
}

export interface AddPackageValue {
  readonly creator: string;
  readonly package: MemPackageValue;
  /** Always "": a package submitted under the "inert" policy may not carry coins. */
  readonly send: string;
  /** The storage deposit cap; under "inert" it is charged when the package is enabled. */
  readonly max_deposit: string;
}

export type AdenaMessage =
  | { readonly type: "/vm.m_call"; readonly value: CallValue }
  | { readonly type: "/vm.m_addpkg"; readonly value: AddPackageValue }
  | { readonly type: "/auth.m_create_session"; readonly value: CreateSessionValue }
  | { readonly type: "/auth.m_revoke_session"; readonly value: RevokeSessionValue };

/** `price.amount` ugnot buys `price.gas` gas (auth/gasprice: 1ugnot per 1000 gas). */
export interface GasPrice {
  readonly gas: bigint;
  readonly amount: bigint;
}

export type ChainEvent =
  | { readonly kind: "world"; readonly type: string; readonly attrs: Readonly<Record<string, string>>; readonly pkgPath: string }
  | { readonly kind: "deposit"; readonly bytes: number; readonly ugnot: bigint; readonly pkgPath: string }
  | { readonly kind: "refund"; readonly bytes: number; readonly ugnot: bigint; readonly pkgPath: string; readonly withheld: boolean };

export interface Simulation {
  readonly gasUsed: bigint;
  readonly events: readonly ChainEvent[];
  /** Sum of the simulated storage deposits, every realm. */
  readonly depositUgnot: bigint;
  /**
   * One entry per result the simulated calls returned, in message order: for
   * Join and Do, the world's reply text (untrusted). `Rpc.simulate` (and so
   * `simulateUnsigned`) always sets it; a wallet that simulates on its own
   * (Adena) leaves it out.
   */
  readonly returns?: readonly string[];
}

export interface TxOutcome {
  /** base64 tx hash */
  readonly hash: string;
  readonly height: number;
  /** One entry per result the call returned; for Do, its output text. */
  readonly returns: readonly string[];
  readonly events: readonly ChainEvent[];
  readonly gasUsed: bigint | null;
  readonly gasWanted: bigint | null;
  readonly feeUgnot: bigint | null;
  readonly depositUgnot: bigint;
}

export interface SessionInfo {
  readonly address: string;
  readonly master: string;
  readonly accountNumber: string;
  readonly sequence: string;
  readonly expiresAt: number;
  readonly spendLimit: bigint;
  readonly spendPeriod: number;
  readonly spendUsed: bigint;
  readonly spendReset: number;
  readonly allowPaths: readonly string[];
  /** The session key's public key (base64 of its 33 bytes), as the chain keeps it from the grant: enough to revoke it without the key. */
  readonly pubKeyB64?: string;
}
