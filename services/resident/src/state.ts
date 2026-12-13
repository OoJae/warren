// The resident's state file: the session key and where it plays. It holds
// the session key only, never the operator's master key; it is written with
// mode 600 in a directory with mode 700, and refused on load if anyone else
// can read it (as ssh refuses a private key). Nothing here is ever logged.

import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { bech32 } from "@scure/base";
import { addressFromPubKey, isAddress, keyFromPrivate, newSessionKey, type KeyPair } from "@warren/session-signer";

export const STATE_VERSION = 1;

/** Where state lives unless --state or RESIDENT_STATE says otherwise: outside any repository. */
export function defaultStatePath(): string {
  const base = process.env["XDG_STATE_HOME"] ?? join(homedir(), ".local", "state");
  return join(base, "warren-resident", "state.json");
}

/** The bot's journal (transcript, travelogue, counters) sits next to its state file. */
export function dataDirFor(statePath: string): string {
  return join(dirname(resolve(statePath)), "data");
}

export interface GrantPlan {
  /** Gas fees and storage deposits together, per period (ugnot). */
  readonly spendLimitUgnot: string;
  /** Seconds after which the allowance refills; 0 = never. */
  readonly spendPeriodSec: number;
  /** How long the session lasts, as gnokey's -expires-at takes it ("72h", "3d"). */
  readonly expires: string;
}

export interface ResidentState {
  readonly version: typeof STATE_VERSION;
  readonly network: string;
  readonly rpc: string;
  readonly chainId: string;
  readonly world: string;
  /** The player's name in the world. */
  readonly name: string;
  /** The operator's account (public), once known: the caller of every command. */
  readonly master: string | null;
  readonly kind: string;
  readonly model: string;
  readonly operator: string;
  readonly grant: GrantPlan;
  readonly session: {
    readonly address: string;
    /** Raw 33-byte public key, base64. */
    readonly pubKeyB64: string;
    /** 32-byte secret, hex. The only secret in the file. */
    readonly privKeyHex: string;
  };
  readonly createdAt: string;
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

/** A fresh session key in the state's shape. */
export function newSessionState(): { key: KeyPair; session: ResidentState["session"] } {
  const key = newSessionKey();
  return { key, session: { address: key.address, pubKeyB64: Buffer.from(key.pub).toString("base64"), privKeyHex: hex(key.priv) } };
}

/**
 * A secp256k1 public key as gnokey's -pubkey takes it: bech32 "gpub" of the
 * amino Any {type_url "/tm.PubKeySecp256k1", value: PubKeySecp256k1{key}}.
 */
export function pubKeyBech32(pub: Uint8Array): string {
  if (pub.length !== 33) throw new RangeError("expected a 33-byte compressed public key");
  const type = new TextEncoder().encode("/tm.PubKeySecp256k1");
  const inner = Uint8Array.from([0x0a, 33, ...pub]);
  const any = Uint8Array.from([0x0a, type.length, ...type, 0x12, inner.length, ...inner]);
  return bech32.encode("gpub", bech32.toWords(any), false);
}

/** The session key of a state, checked against the address it claims. */
export function sessionKeyOf(state: ResidentState): KeyPair {
  if (!/^[0-9a-f]{64}$/u.test(state.session.privKeyHex)) throw new Error("the state file's session key is malformed");
  const key = keyFromPrivate(Uint8Array.from(Buffer.from(state.session.privKeyHex, "hex")));
  if (key.address !== state.session.address || addressFromPubKey(key.pub) !== state.session.address) {
    throw new Error("the state file's session key does not match its address");
  }
  return key;
}

function check(s: unknown): ResidentState {
  const o = s as Partial<ResidentState> | null;
  const str = (v: unknown): v is string => typeof v === "string";
  if (!o || o.version !== STATE_VERSION) throw new Error("not a resident state file (version)");
  if (!str(o.rpc) || !str(o.chainId) || !str(o.world) || !str(o.name) || !str(o.network)) throw new Error("the state file is missing its network");
  if (o.master !== null && (!str(o.master) || !isAddress(o.master))) throw new Error("the state file's master is not an address");
  if (!o.session || !str(o.session.address) || !str(o.session.privKeyHex) || !str(o.session.pubKeyB64)) throw new Error("the state file has no session key");
  if (!o.grant || !str(o.grant.spendLimitUgnot) || typeof o.grant.spendPeriodSec !== "number" || !str(o.grant.expires)) {
    throw new Error("the state file has no grant plan");
  }
  return o as ResidentState;
}

/** Load a state file; refuses one that others can read or write. */
export async function readState(path: string): Promise<ResidentState> {
  const st = await stat(path);
  if ((st.mode & 0o077) !== 0) {
    throw new Error(`${path} is readable by other users (mode ${(st.mode & 0o777).toString(8)}); run: chmod 600 ${path}`);
  }
  const state = check(JSON.parse(await readFile(path, "utf8")) as unknown);
  sessionKeyOf(state);
  return state;
}

/**
 * Write a state file with mode 600 (its directory 700), atomically. Refuses
 * to replace an existing one unless `force`: that would orphan a session the
 * operator granted.
 */
export async function writeState(path: string, state: ResidentState, force = false): Promise<void> {
  const dir = dirname(resolve(path));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!force) {
    try {
      await stat(path);
      throw new Error(`${path} already exists; pass --force to replace it (the old session key is then lost: revoke it first)`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  const tmp = join(dir, `.state-${randomBytes(6).toString("hex")}.tmp`);
  const fh = await open(tmp, "wx", 0o600);
  try {
    await fh.writeFile(`${JSON.stringify(state, null, 2)}\n`);
  } finally {
    await fh.close();
  }
  try {
    await chmod(tmp, 0o600);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => undefined);
    throw e;
  }
}

/** Record the operator's master address in an existing state file. */
export async function setMaster(path: string, master: string): Promise<ResidentState> {
  if (!isAddress(master)) throw new Error(`${master} is not an address`);
  const state = await readState(path);
  const next: ResidentState = { ...state, master };
  await writeState(path, next, true);
  return next;
}
