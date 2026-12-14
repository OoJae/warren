// Setup keeps the main key out of the server. It makes a fresh session key,
// writes it (and nothing else secret) to the state file, and prints the
// gnokey commands the operator runs with their own main key:
//
//   1. Join the world as the agent's player;
//   2. create the session the server holds: calls to the world realm only,
//      a spend limit, an expiry;
//   3. DeclareResident(sessionKey, kind, model, operator): from then on the
//      world labels the player [AI] wherever others see it, and the
//      declaration can be updated but never withdrawn.
//
// On a local gnodev only, `--auto` does the three itself: it makes a
// throwaway main key, funds it from gnodev's public test1 key, and sends
// the three messages in one transaction. That main key is never saved.

import { GnoJSONRPCProvider, GnoWallet } from "@gnolang/gno-js-client";
import { TransactionEndpoint } from "@gnolang/tm2-js-client";
import { callMessage, createRpc, gnot, grantMessage, isAddress, keySigner, newSessionKey, type KeyPair } from "@warren/session-signer";

import { GRANT_CLOCK_SKEW_SEC, GRANT_SPEND_CEILING_UGNOT, MAX_EXPIRES_SEC, durationSec, grantSpendBound, isLocalRpc, type Network } from "./config.ts";
import { newSessionState, pubKeyBech32, writeState, type AgentState } from "./state.ts";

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
  /** The operator's main account (public). With --auto it is made here instead. */
  readonly master: string;
  readonly force: boolean;
}

const enc = new TextEncoder();

/** Why the world (or this server) would refuse these values, checked before any key is made. */
export function setupProblem(i: SetupInput): string | null {
  if (!/^[a-z][a-z0-9_-]{2,15}$/u.test(i.name)) return "the name must be 3 to 16 of a-z, 0-9, _ and -, starting with a letter";
  if (!/^[a-z]{2,16}$/u.test(i.kind)) return "the kind must be 2 to 16 of a-z, such as llm or bot";
  if (enc.encode(i.model).length > 48 || enc.encode(i.operator).length > 48) return "model and operator are at most 48 bytes each";
  if (i.model.trim() === "") return "name the model the agent runs (--model)";
  if (i.operator.trim() === "") return "name the operator: who runs this agent (--operator)";
  if (i.spendLimitUgnot <= 0n) return "the spend limit must be positive";
  if (!Number.isSafeInteger(i.spendPeriodSec) || i.spendPeriodSec < 0 || i.spendPeriodSec > 30 * 86_400) return "the spend period is 0 to 2592000 seconds";
  let exp: number;
  try {
    exp = durationSec(i.expires);
  } catch (e) {
    return (e as Error).message;
  }
  if (exp < 60 || exp > MAX_EXPIRES_SEC) return "the session should last between a minute and 7 days";
  // The server refuses to sign under a grant that could spend more (sender.ts grantProblem).
  const bound = grantSpendBound(i.spendLimitUgnot, i.spendPeriodSec, exp + GRANT_CLOCK_SKEW_SEC);
  if (bound > GRANT_SPEND_CEILING_UGNOT) {
    return `that grant could spend up to ${bound.toString()} ugnot before it expires; the server signs only under a grant of at most ${GRANT_SPEND_CEILING_UGNOT.toString()} ugnot (${gnot(GRANT_SPEND_CEILING_UGNOT)} GNOT): lower --spend-limit, or set --spend-period 0`;
  }
  if (!isAddress(i.master)) return `${i.master === "" ? "(empty)" : i.master} is not an address: pass your main account's public g1 address with --master`;
  return null;
}

/** Make the session key and write the state file (mode 600). */
export async function createState(i: SetupInput, now = new Date()): Promise<{ state: AgentState; key: KeyPair }> {
  const problem = setupProblem(i);
  if (problem) throw new Error(problem);
  const { key, session } = newSessionState();
  const state: AgentState = {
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
 * Fees: Onyx, mainnet and gnodev price gas at 1 ugnot per 1000 gas
 * (auth/gasprice, read 2026-12-14), and the whole fee offered is charged.
 * On a local gnodev Join used 9.0M gas and DeclareResident 6.6M, so 30M
 * (0.03 GNOT) leaves room; the session grant used 1.4M of its 10M.
 */
export function operatorCommands(state: AgentState, keyName: string): { title: string; command: string }[] {
  const net = `-broadcast -chainid ${shq(state.chainId)} -remote ${shq(remoteOf(state.rpc))}`;
  const pub = pubKeyBech32(Buffer.from(state.session.pubKeyB64, "base64"));
  const w = shq(state.world);
  const key = shq(keyName);
  const period = state.grant.spendPeriodSec === 0 ? "for its whole life" : `every ${String(state.grant.spendPeriodSec)} s`;
  return [
    {
      title: `1. Join the world as ${state.name} (it stored 0.2491 GNOT of deposit on a local gnodev). Skip it if this account has joined: the world keeps the name it joined with, and step 3 then labels that player [AI] for good`,
      command: `gnokey maketx call -pkgpath ${w} -func Join -args ${shq(state.name)} -gas-fee 30000ugnot -gas-wanted 30000000 -max-deposit 500000ugnot ${net} ${key}`,
    },
    {
      title: `2. Create the session this server holds: calls to the world only, at most ${state.grant.spendLimitUgnot} ugnot ${period}, expiring in ${state.grant.expires}`,
      command: `gnokey maketx session create -pubkey ${pub} -allow-paths ${shq(`vm/exec:${state.world}`)} -spend-limit ${state.grant.spendLimitUgnot}ugnot -spend-period ${String(state.grant.spendPeriodSec)} -expires-at ${shq(state.grant.expires)} -gas-fee 10000ugnot -gas-wanted 10000000 ${net} ${key}`,
    },
    {
      title: "3. Declare the player an AI resident with that session key (one way: the [AI] label can be updated, never withdrawn)",
      command: `gnokey maketx call -pkgpath ${w} -func DeclareResident -args ${state.session.address} -args ${shq(state.kind)} -args ${shq(state.model)} -args ${shq(state.operator)} -gas-fee 30000ugnot -gas-wanted 30000000 -max-deposit 300000ugnot ${net} ${key}`,
    },
  ];
}

/** The operator's brake: revoke the server's session at once. */
export function revokeCommand(state: AgentState, keyName: string): string {
  const pub = pubKeyBech32(Buffer.from(state.session.pubKeyB64, "base64"));
  return `gnokey maketx session revoke -pubkey ${pub} -gas-fee 10000ugnot -gas-wanted 10000000 -broadcast -chainid ${shq(state.chainId)} -remote ${shq(remoteOf(state.rpc))} ${shq(keyName)}`;
}

export interface AutoResult {
  readonly master: string;
  readonly hash: string;
  readonly expiresAt: number;
}

/** Local gnodev only: send `ugnot` to `to` from gnodev's public test1 key. */
export async function fundFromTest1(rpcUrl: string, to: string, ugnot: number): Promise<void> {
  if (!isLocalRpc(rpcUrl)) throw new Error(`test1 is gnodev's public key: it funds accounts on a local node only, not ${rpcUrl}`);
  const funder = await GnoWallet.fromMnemonic(TEST1_MNEMONIC);
  funder.connect(await GnoJSONRPCProvider.create(rpcUrl));
  await funder.transferFunds(to, new Map([["ugnot", ugnot]]), TransactionEndpoint.BROADCAST_TX_COMMIT, { gas_wanted: 5_000_000n, gas_fee: "5000ugnot" });
}

/**
 * Refuses a node --auto may not sign for (not on this machine, or not a
 * gnodev on chain "dev"), before setup writes a state file it would orphan.
 */
export async function checkAutoTarget(rpcUrl: string): Promise<void> {
  if (!isLocalRpc(rpcUrl)) throw new Error(`--auto signs with gnodev's public test1 key and only runs against a local node, not ${rpcUrl}`);
  const st = await createRpc(rpcUrl).status();
  if (st.chainId !== "dev") throw new Error(`--auto only runs on a gnodev chain (chain id dev), not ${st.chainId}`);
}

/** A throwaway main key for --auto (made before the state file, which records its address). */
export function throwawayMaster(): KeyPair {
  return newSessionKey();
}

/**
 * Local gnodev only: a throwaway main key, funded from test1, joins, grants
 * the session and declares the resident in one transaction. Refuses any
 * node that is not on this machine or not on chain "dev".
 */
export async function autoLocal(state: AgentState, sessionKey: KeyPair, masterKey: KeyPair, fundUgnot = 20_000_000): Promise<AutoResult> {
  if (!isLocalRpc(state.rpc)) throw new Error(`--auto signs with gnodev's public test1 key and only runs against a local node, not ${state.rpc}`);
  if (masterKey.address !== state.master) throw new Error("the throwaway main key does not match the state file");
  const rpc = createRpc(state.rpc);
  const st = await rpc.status();
  if (st.chainId !== "dev") throw new Error(`--auto only runs on a gnodev chain (chain id dev), not ${st.chainId}`);

  await fundFromTest1(state.rpc, masterKey.address, fundUgnot);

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
  ], "warren-mcp: join, grant a session, declare an AI resident");
  return { master: masterKey.address, hash: out.hash, expiresAt };
}
