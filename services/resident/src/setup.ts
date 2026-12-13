// Setup keeps the master key out of the bot. It makes a fresh session key,
// writes it (and nothing else secret) to the state file, and prints the
// three gnokey commands the operator runs with their own master key:
//
//   1. Join the world as the resident's player;
//   2. create the session the bot will hold: the world realm only, a tight
//      spend limit, a short expiry;
//   3. DeclareResident(sessionKey, "llm", model, operator): from then on the
//      player's says and emotes carry [AI], and the declaration cannot be
//      withdrawn (only updated).
//
// On a local gnodev only, `--auto` does those steps itself: it makes a
// throwaway master, funds it from gnodev's public test1 key, and sends the
// three messages in one transaction. That master is not saved anywhere.

import { GnoJSONRPCProvider, GnoWallet } from "@gnolang/gno-js-client";
import { TransactionEndpoint } from "@gnolang/tm2-js-client";
import {
  callMessage, createRpc, grantMessage, isAddress, keySigner, newSessionKey, type KeyPair,
} from "@warren/session-signer";

import { MAX_EXPIRES_SEC, durationSec, isLocalRpc, type Network } from "./config.ts";
import { newSessionState, pubKeyBech32, writeState, type ResidentState } from "./state.ts";

/** gnodev's well-known, publicly documented test1 key: local dev chains only. */
const TEST1_MNEMONIC =
  "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";

export interface SetupInput {
  readonly network: Network;
  readonly statePath: string;
  readonly name: string;
  readonly kind: string;
  readonly model: string;
  readonly operator: string;
  readonly spendLimitUgnot: bigint;
  readonly spendPeriodSec: number;
  readonly expires: string;
  readonly master: string | null;
  readonly force: boolean;
}

const enc = new TextEncoder();

/** Why the world would refuse these values, checked before any key is made. */
export function setupProblem(i: SetupInput): string | null {
  if (!/^[a-z][a-z0-9_-]{2,15}$/u.test(i.name)) return "the name must be 3 to 16 of a-z, 0-9, _ and -, starting with a letter";
  if (!/^[a-z]{2,16}$/u.test(i.kind)) return "the kind must be 2 to 16 of a-z, such as llm";
  if (enc.encode(i.model).length > 48 || enc.encode(i.operator).length > 48) return "model and operator are at most 48 bytes each";
  if (i.model.trim() === "") return "name the model the resident runs";
  if (i.operator.trim() === "") return "name the operator: who runs this resident";
  if (i.spendLimitUgnot <= 0n) return "the spend limit must be positive";
  if (!Number.isSafeInteger(i.spendPeriodSec) || i.spendPeriodSec < 0 || i.spendPeriodSec > 30 * 86_400) return "the spend period is 0 to 2592000 seconds";
  let exp: number;
  try {
    exp = durationSec(i.expires);
  } catch (e) {
    return (e as Error).message;
  }
  if (exp < 60 || exp > MAX_EXPIRES_SEC) return "the session should last between a minute and 30 days";
  if (i.master !== null && !isAddress(i.master)) return `${i.master} is not an address`;
  return null;
}

/** Make the session key and write the state file (mode 600). */
export async function createState(i: SetupInput, now = new Date()): Promise<{ state: ResidentState; key: KeyPair }> {
  const problem = setupProblem(i);
  if (problem) throw new Error(problem);
  const { key, session } = newSessionState();
  const state: ResidentState = {
    version: 1,
    network: i.network.name,
    rpc: i.network.rpc,
    chainId: i.network.chainId,
    world: i.network.world,
    name: i.name,
    master: i.master,
    kind: i.kind,
    model: i.model,
    operator: i.operator,
    grant: { spendLimitUgnot: i.spendLimitUgnot.toString(), spendPeriodSec: i.spendPeriodSec, expires: i.expires },
    session,
    createdAt: now.toISOString(),
  };
  await writeState(i.statePath, state, i.force);
  return { state, key };
}

/** Quote one shell word (POSIX sh). */
export function shq(s: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/u.test(s) ? s : `'${s.replace(/'/gu, `'\\''`)}'`;
}

function remoteOf(rpc: string): string {
  return isLocalRpc(rpc) ? rpc.replace(/^https?:\/\//u, "") : rpc;
}

/**
 * The gnokey commands the operator runs with their own key (`keyName`).
 * Fees: Onyx and mainnet price gas at 1 ugnot per 1000 gas; the whole fee
 * is charged, so these are the README's figures, not more.
 */
export function operatorCommands(state: ResidentState, keyName: string): { title: string; command: string }[] {
  const net = `-broadcast -chainid ${shq(state.chainId)} -remote ${shq(remoteOf(state.rpc))}`;
  const pub = pubKeyBech32(Buffer.from(state.session.pubKeyB64, "base64"));
  const w = shq(state.world);
  const key = shq(keyName);
  const period = state.grant.spendPeriodSec === 0 ? "in all" : `every ${String(state.grant.spendPeriodSec)} s`;
  return [
    {
      title: `1. Join the world as ${state.name} (skip if this account has joined; 0.25 GNOT deposit, refunded on Leave)`,
      command: `gnokey maketx call -pkgpath ${w} -func Join -args ${shq(state.name)} -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot ${net} ${key}`,
    },
    {
      title: `2. Create the session the bot holds: calls to the world only, at most ${state.grant.spendLimitUgnot} ugnot ${period}, expiring in ${state.grant.expires}`,
      command: `gnokey maketx session create -pubkey ${pub} -allow-paths ${shq(`vm/exec:${state.world}`)} -spend-limit ${state.grant.spendLimitUgnot}ugnot -spend-period ${String(state.grant.spendPeriodSec)} -expires-at ${shq(state.grant.expires)} -gas-fee 10000ugnot -gas-wanted 10000000 ${net} ${key}`,
    },
    {
      title: "3. Declare the player an AI resident with that session key (one way: the [AI] label can be updated, never withdrawn)",
      command: `gnokey maketx call -pkgpath ${w} -func DeclareResident -args ${state.session.address} -args ${shq(state.kind)} -args ${shq(state.model)} -args ${shq(state.operator)} -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 300000ugnot ${net} ${key}`,
    },
  ];
}

/** The operator's emergency brake: revoke the bot's session at once. */
export function revokeCommand(state: ResidentState, keyName: string): string {
  const pub = pubKeyBech32(Buffer.from(state.session.pubKeyB64, "base64"));
  return `gnokey maketx session revoke -pubkey ${pub} -gas-fee 10000ugnot -gas-wanted 10000000 -broadcast -chainid ${shq(state.chainId)} -remote ${shq(remoteOf(state.rpc))} ${shq(keyName)}`;
}

export interface AutoResult {
  readonly master: string;
  readonly hash: string;
  readonly reply: string;
  readonly expiresAt: number;
}

/**
 * Local gnodev only: a throwaway master, funded from test1, joins, grants
 * the session and declares the resident in one transaction. Refuses any
 * node that is not on this machine or not on chain "dev".
 */
export async function autoLocal(state: ResidentState, sessionKey: KeyPair, fundUgnot = 20_000_000): Promise<AutoResult> {
  if (!isLocalRpc(state.rpc)) throw new Error(`--auto signs with gnodev's public test1 key and only runs against a local node, not ${state.rpc}`);
  const rpc = createRpc(state.rpc);
  const st = await rpc.status();
  if (st.chainId !== "dev") throw new Error(`--auto only runs on a gnodev chain (chain id dev), not ${st.chainId}`);

  const funder = await GnoWallet.fromMnemonic(TEST1_MNEMONIC);
  funder.connect(await GnoJSONRPCProvider.create(state.rpc));
  const masterKey = newSessionKey(); // a throwaway master for this local resident
  await funder.transferFunds(masterKey.address, new Map([["ugnot", fundUgnot]]), TransactionEndpoint.BROADCAST_TX_COMMIT, { gas_wanted: 5_000_000n, gas_fee: "5000ugnot" });

  const master = keySigner(rpc, st.chainId, masterKey);
  // gnodev makes blocks on demand, so its last block time can be old: count from now.
  const expiresAt = Math.max(st.time, Math.floor(Date.now() / 1000)) + durationSec(state.grant.expires);
  const out = await master.send([
    callMessage(masterKey.address, state.world, "Join", [state.name]),
    grantMessage({
      master: masterKey.address, sessionPub: sessionKey.pub, worldPath: state.world,
      spendLimitUgnot: BigInt(state.grant.spendLimitUgnot), spendPeriodSec: state.grant.spendPeriodSec, expiresAt,
    }),
    callMessage(masterKey.address, state.world, "DeclareResident", [sessionKey.address, state.kind, state.model, state.operator]),
  ], "warren resident: join, grant a session, declare an AI resident");
  return { master: masterKey.address, hash: out.hash, reply: out.returns[0] ?? "", expiresAt };
}
