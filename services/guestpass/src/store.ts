// The pool's state on disk: one JSON file (mode 600), written whole and
// renamed into place, so a crash leaves the old state or the new one. It
// holds no key: session keys are the guests', and the sponsor's words stay
// in their own file. A lock file beside it keeps a second process (a
// dispenser and a minting run) off the same pool, because two processes
// signing for one account would race its sequence and could lend it twice.

import { open, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { ClientRecord } from "./limits.ts";
import type { PassKind } from "./codes.ts";

export type SlotStatus =
  /** not a player, no sessions */
  | "idle"
  /** joining and (staged passes) playing the first part of the quest */
  | "preparing"
  /** a staged player waiting for a guest; no sessions */
  | "ready"
  /** granting a session */
  | "leasing"
  /** a guest holds a session */
  | "leased"
  /** revoking every session and leaving */
  | "releasing"
  /** a step stopped half-way (or the process did): release before any other use */
  | "dirty"
  /** set aside until a person looks (see note): staging failed again and again. `release <n>` frees it. */
  | "held";

export interface Lease {
  readonly id: string;
  readonly source: "dispenser" | "minted";
  /** HMAC of the client's address; "" for a minted pass */
  readonly client: string;
  readonly session: string;
  readonly sessionPub: string;
  /** sha256 of the return token, hex; "" when there is none */
  readonly returnTokenHash: string;
  readonly name: string;
  readonly kind: PassKind;
  readonly cap: string;
  readonly grantHeight: number;
  /** the hash of the transaction that granted the session (base64) */
  readonly grantTx: string;
  readonly expiresAt: number;
}

export interface Slot {
  readonly index: number;
  readonly address: string;
  status: SlotStatus;
  /** the player's name while the account is joined, else "" */
  name: string;
  /** the account's balance (ugnot) when this cycle began, before Join: what the cycle's burn is measured from */
  cycleStart: string | null;
  lease: Lease | null;
  note: string;
}

export interface Closed {
  readonly id: string;
  readonly account: string;
  readonly name: string;
  readonly kind: PassKind;
  readonly source: "dispenser" | "minted";
  readonly grantHeight: number;
  readonly grantTx: string;
  /** the client's HMAC id, "" for a minted pass; kept so a flag the watcher reads late reaches the guest who sent it */
  readonly client?: string;
  readonly endHeight: number;
  /** the hash of the transaction that ended it, "" if none was needed */
  readonly endTx: string;
  readonly reason: string;
  /** what the whole cycle cost the pool: fees plus deposits that did not come back (ugnot) */
  readonly burn: string;
  /** the session's spend_used at the end (ugnot), or "" if unknown */
  readonly spendUsed: string;
  readonly endedAt: string;
}

/** Every guest name the pool has used, so a name in a room's log can be traced to a pool account. */
export interface NameRecord {
  readonly account: string;
  readonly name: string;
  readonly joined: number;
  left: number | null;
}

export interface PoolState {
  version: 1;
  chainId: string;
  world: string;
  /**
   * Unused: files from before client ids were keyed by the sponsor's
   * treasury key (pool.ts clientSalt) kept their HMAC salt here, beside the
   * ids it keys. New files do not have it.
   */
  salt?: string;
  slots: Slot[];
  closed: Closed[];
  names: NameRecord[];
  /** every session address ever granted: a key is never granted twice */
  granted: string[];
  clients: Record<string, ClientRecord>;
  days: Record<string, { passes: number; burn: string }>;
  /** fees of treasury top-ups and drains (ugnot) */
  transferFees: string;
  /** the next height the watcher reads */
  watchFrom: number;
  /** stagings that failed in a row; at pool.ts STAGING_FAILURE_LIMIT staging stops until an operator acts */
  stagingFailures?: number;
}

export class StoreError extends Error {
  override readonly name = "StoreError";
}

export interface Store {
  readonly path: string;
  load(): Promise<PoolState | null>;
  save(s: PoolState): Promise<void>;
  /** Take the lock; throws StoreError if another live process holds it. */
  lock(): Promise<void>;
  unlock(): Promise<void>;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function fileStore(path: string): Store {
  const lockPath = `${path}.lock`;
  let writing: Promise<void> = Promise.resolve();
  let locked = false;
  return {
    path,
    async load() {
      let raw: string;
      try {
        raw = await readFile(path, "utf8");
      } catch {
        return null;
      }
      const s = JSON.parse(raw) as { version?: unknown };
      if (s.version !== 1) throw new StoreError(`${path}: unknown state version`);
      return s as PoolState;
    },
    save(s) {
      // Writes are queued so two saves never interleave their renames.
      const body = `${JSON.stringify(s, null, 2)}\n`;
      writing = writing.then(async () => {
        const tmp = `${path}.${String(process.pid)}.tmp`;
        await writeFile(tmp, body, { mode: 0o600 });
        await rename(tmp, path);
      });
      return writing;
    },
    async lock() {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const fh = await open(lockPath, "wx", 0o600);
          await fh.writeFile(String(process.pid));
          await fh.close();
          locked = true;
          return;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
          const pid = Number((await readFile(lockPath, "utf8").catch(() => "")).trim());
          if (Number.isSafeInteger(pid) && pid > 0 && alive(pid)) {
            throw new StoreError(`another process (pid ${String(pid)}) is using the pool in ${path}; stop it first`);
          }
          await rm(lockPath, { force: true });
        }
      }
      throw new StoreError(`cannot lock ${path}`);
    },
    async unlock() {
      if (!locked) return;
      locked = false;
      await rm(lockPath, { force: true });
    },
  };
}
