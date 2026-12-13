// The shapes every watcher works with, whichever source they came from: a
// tx-indexer (GraphQL) or a node's JSON-RPC. Both are normalised to these.

/** One message of a transaction. Only what the watchers read is decoded. */
export type Msg =
  | {
      readonly kind: "call";
      readonly caller: string;
      readonly pkgPath: string;
      readonly func: string;
      readonly args: readonly string[];
      /** coins attached (gnokey -send), e.g. "1000000ugnot"; "" for none */
      readonly send: string;
      /** the caller's storage deposit cap; "" when the call set none */
      readonly maxDeposit: string;
    }
  | { readonly kind: "addpkg"; readonly creator: string; readonly pkgPath: string; readonly maxDeposit: string }
  | { readonly kind: "run"; readonly caller: string }
  | { readonly kind: "send"; readonly from: string; readonly to: string; readonly amount: string }
  | { readonly kind: "other"; readonly type: string };

export interface Attr {
  readonly key: string;
  readonly value: string;
}

/**
 * An event a transaction emitted. "gno" is a realm's chain.Emit; the storage
 * events are the VM's (tm2's StorageDepositEvent and StorageUnlockEvent):
 * one per realm whose stored bytes changed in the message, charged to (or
 * refunded to) the message's caller.
 */
export type ChainEvent =
  | { readonly kind: "gno"; readonly type: string; readonly pkgPath: string; readonly attrs: readonly Attr[] }
  | { readonly kind: "deposit"; readonly pkgPath: string; readonly bytes: number; readonly ugnot: number }
  | {
      readonly kind: "unlock";
      readonly pkgPath: string;
      /** negative: the bytes freed */
      readonly bytes: number;
      readonly ugnot: number;
      /** true when the refund went to the storage fee collector, not the caller */
      readonly withheld: boolean;
    }
  | { readonly kind: "transfer"; readonly from: string; readonly to: string; readonly coins: string }
  | { readonly kind: "unknown"; readonly raw: string };

export interface Tx {
  /** base64 SHA-256 of the tx bytes, as gnokey, the tx-indexer and the RPC's tx method write it */
  readonly hash: string;
  readonly height: number;
  /** position in its block */
  readonly index: number;
  readonly success: boolean;
  readonly gasWanted: number;
  readonly gasUsed: number;
  readonly msgs: readonly Msg[];
  /** empty when the transaction failed: a failed transaction's events are reverted */
  readonly events: readonly ChainEvent[];
  /** the error, "" on success. For a VM panic, the panic value: text the panicking code chose. */
  readonly error: string;
  /** the full log; for a VM panic it carries the stack trace */
  readonly log: string;
}

/** The account that signed for the transaction's first message, "" if none. */
export function signer(tx: Tx): string {
  const m = tx.msgs[0];
  if (m === undefined) return "";
  switch (m.kind) {
    case "call":
    case "run":
      return m.caller;
    case "addpkg":
      return m.creator;
    case "send":
      return m.from;
    case "other":
      return "";
  }
}
