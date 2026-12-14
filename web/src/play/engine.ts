// The play engine: everything that needs the chain libraries, loaded with
// import() when a visitor starts to play (ghosts never download it). It
// wires a wallet (Adena or the burner) to the session manager and hands the
// shell a PlayControl (src/session/types.ts).

import {
  type AdenaMessage, GAS_PROBE_MAX, type GasPrice, type Rpc, type Simulation, type TxOutcome, type Vault, WarrenTxError, addPackageMessage,
  burnerId, callMessage, createRpc, feeFor, gasWantedFor, newSessionKey, openVault, sessionSigner,
} from "@warren/session-signer";
import type { Network } from "../config/networks.ts";
import type {
  CostPreview, DeployCost, DeployPackage, JoinResult, PlayControl, PlayHooks, SessionView,
} from "../session/types.ts";
import type { CommandSigner, MasterAccount, PlayMode, PlayPort } from "../wallet/types.ts";
import { SANDBOX_BUILD } from "../sandbox/booted.ts";
import { watchedFetch } from "../sandbox/store.ts";
import { AdenaWallet } from "./adena.ts";
import { BurnerWallet } from "./burner.ts";

export { BURNER_READY_UGNOT } from "./burner.ts";
// The ghost trial rides in this chunk: it needs the same chain libraries, and only once a ghost tries a command.
export { TRIAL_MAX_COMMANDS, TrialUnavailable, pageTrial, type Trial, type TrialAnswer, type TrialRoom } from "./trial.ts";
import { createSessionManager, joinMessage } from "./session.ts";

let shared: { rpc: Rpc; vault: Promise<Vault> } | null = null;

/** One RPC client and one vault per page. */
function chain(net: Network): { rpc: Rpc; vault: Promise<Vault> } {
  shared ??= { rpc: createRpc(net.rpcUrl, SANDBOX_BUILD ? { fetch: watchedFetch(net.rpcUrl) } : {}), vault: openVault() };
  return shared;
}

/** Join's costs from design-core §9.7 (2.5 KB stored; ~13M gas), for accounts the chain cannot simulate yet. */
const JOIN_ESTIMATE: CostPreview = { feeUgnot: 16_000n, depositUgnot: 247_100n, bytes: 2471, estimate: true };

/**
 * What an account must hold for this client to join with it, rounded up to
 * 0.01 GNOT: Join's deposit (JOIN_ESTIMATE's, plus 100 bytes for a long name
 * and a session grant) and the gas its simulation holds back first
 * (GAS_PROBE_MAX at the chain's price: 0.08 GNOT at 1 ugnot per 1,000 gas,
 * of which a Join burns about 0.01). Under it the simulation fails on the
 * deposit ("unable to transfer deposit …, insufficient coins", which the
 * signer reads as "Something went wrong."): on gnodev a Join's simulation
 * failed so with 0.1, 0.3 and 0.33 GNOT and passed with 0.36.
 */
export function joinNeeds(price: GasPrice): { needsUgnot: bigint; probeUgnot: bigint } {
  const probeUgnot = feeFor(GAS_PROBE_MAX, price);
  const need = JOIN_ESTIMATE.depositUgnot + 10_000n + probeUgnot;
  return { needsUgnot: ((need + 9_999n) / 10_000n) * 10_000n, probeUgnot };
}

async function costOf(rpc: Rpc, sim: Simulation): Promise<CostPreview> {
  const price = await rpc.gasPrice();
  let bytes = 0;
  for (const e of sim.events) if (e.kind === "deposit" && e.bytes > 0) bytes += e.bytes;
  return { feeUgnot: feeFor(gasWantedFor(sim.gasUsed), price), depositUgnot: sim.depositUgnot, bytes, estimate: false };
}

/** Lines of a call's output (Join returns the welcome and the spawn's look). */
function linesOf(o: TxOutcome): string[] {
  return o.returns.flatMap((r) => r.split("\n")).filter((l, i, all) => !(l === "" && i === all.length - 1));
}

function mustBeWorldCall(msg: AdenaMessage, net: Network): void {
  if (msg.type !== "/vm.m_call" || msg.value.pkg_path !== net.worldPath) throw new RangeError("Warren signs world calls only");
}

/** A world call by the main key; `maxDeposit` raises the usual 0.5 GNOT cap (a Dig with its back exit stores ~4 KB). */
function worldCall(master: string, net: Network, func: string, args: readonly string[], send: string, maxDeposit?: string): AdenaMessage {
  const msg = callMessage(master, net.worldPath, func, args, send);
  if (maxDeposit === undefined || msg.type !== "/vm.m_call") return msg;
  if (!/^\d{1,12}ugnot$/u.test(maxDeposit)) throw new RangeError("a deposit cap is <n>ugnot");
  return { type: msg.type, value: { ...msg.value, max_deposit: maxDeposit } };
}

/** The Workshop's addpkg, signed by the main key (a realm: Warren deploys rooms only). */
function deployMessage(master: string, pkg: DeployPackage): AdenaMessage {
  if (!pkg.path.startsWith("gno.land/r/")) throw new RangeError("the Workshop deploys realms only");
  return addPackageMessage(master, pkg.path, pkg.name, pkg.files, pkg.maxDeposit);
}

/** Connect Adena and return the control for its account (session mode). */
export async function connectAdena(net: Network, hooks: PlayHooks): Promise<{ control: PlayControl; account: MasterAccount; notice: string | null }> {
  const { rpc, vault: vaultP } = chain(net);
  const adena = new AdenaWallet(rpc);
  const account = await adena.connect(net);
  const vault = await vaultP;
  const master = account.address;
  const manager = createSessionManager({
    chainId: net.chainId, worldPath: net.worldPath, master, rpc, vault,
    wallet: adena.master(),
    newKey: newSessionKey,
    makeSigner: (key) => sessionSigner(rpc, net.chainId, master, net.worldPath, key),
    onView: (v) => { hooks.onSession(v); },
  });
  let mode: PlayMode = "session";
  const wallet = adena.commandSigner();
  const port: PlayPort = {
    get mode() { return mode; },
    master,
    get session(): CommandSigner | null { return mode === "session" ? manager.signer() : null; },
    wallet,
    allowanceLeft: () => (mode === "session" ? manager.allowanceLeft() : null),
    lookup: (hash) => rpc.txByHash(hash),
  };
  adena.onChange((e) => { hooks.onWalletChange(e.kind, e.value); });

  const simulateAll = async (msgs: readonly AdenaMessage[]): Promise<Simulation | null> => adena.simulate(msgs);

  async function masterCall(func: string, args: readonly string[], send = "", memo = `warren: ${func.toLowerCase()}`, maxDeposit?: string): Promise<TxOutcome> {
    const msg = worldCall(master, net, func, args, send, maxDeposit);
    mustBeWorldCall(msg, net);
    await simulateAll([msg]); // a refusal here is free and nothing is sent
    return adena.send([msg], memo);
  }

  const control: PlayControl = {
    wallet: "adena",
    adapter: adena,
    port,
    master,
    grantsSessions: true,
    async balance() {
      return (await rpc.account(master))?.ugnot ?? null;
    },
    async previewJoin(name, grant) {
      const msgs: AdenaMessage[] = [joinMessage(master, net.worldPath, name)];
      if (grant) msgs.push(manager.draft(grant, (await rpc.status()).time).msg);
      let sim: Simulation | null;
      try {
        sim = await simulateAll(msgs);
      } catch (e) {
        if (!(e instanceof WarrenTxError) || (e.code !== "insufficient-funds" && e.code !== "unknown")) throw e;
        const [held, price] = await Promise.all([rpc.account(master), rpc.gasPrice()]);
        // no account yet (never funded): the chain cannot simulate; show the estimate
        if (held === null && e.code === "insufficient-funds") return JOIN_ESTIMATE;
        // some GNOT, but too little: say what it holds and what a Join needs, not "Something went wrong."
        const needs = joinNeeds(price);
        if (held !== null && held.ugnot < needs.needsUgnot) return { ...JOIN_ESTIMATE, short: { holdsUgnot: held.ugnot, ...needs } };
        throw e;
      }
      return sim ? costOf(rpc, sim) : JOIN_ESTIMATE;
    },
    async join(name, grant): Promise<JoinResult> {
      const join = joinMessage(master, net.worldPath, name);
      if (!grant) {
        await simulateAll([join]);
        const out = await adena.send([join], "warren: join");
        return { lines: linesOf(out), granted: false, twoApprovals: false };
      }
      try {
        const out = await manager.grant(grant, [join], "warren: join and grant a play session");
        return { lines: linesOf(out), granted: true, twoApprovals: false };
      } catch (e) {
        // Adena refused the pair as such (old Adena, a format it does not take): two approvals (§1.3).
        if (!(e instanceof WarrenTxError) || e.code !== "unsupported") throw e;
        const out = await adena.send([join], "warren: join");
        try {
          await manager.grant(grant);
          return { lines: linesOf(out), granted: true, twoApprovals: true };
        } catch (g) {
          if (g instanceof WarrenTxError && g.code === "unsupported") {
            mode = "wallet";
            hooks.onSession(manager.view());
            return { lines: linesOf(out), granted: false, twoApprovals: true };
          }
          throw g;
        }
      }
    },
    async grant(choice) {
      try {
        await manager.grant(choice);
        mode = "session";
      } catch (e) {
        if (e instanceof WarrenTxError && e.code === "unsupported") mode = "wallet";
        throw e;
      } finally {
        hooks.onSession(manager.view());
      }
    },
    async revoke() {
      await manager.revoke();
    },
    orphans: () => manager.orphans(),
    refresh: () => manager.refresh(),
    useWalletMode() {
      mode = "wallet";
      hooks.onSession(manager.view());
    },
    useSessionMode() {
      mode = "session";
      hooks.onSession(manager.view());
    },
    masterCall,
    // The chain simulates code only for a signed tx (gnolang/gno#6088); Adena signs its own estimate when it asks.
    previewDeploy: () => Promise.resolve(null),
    deploy: (pkg) => adena.send([deployMessage(master, pkg)], "warren: deploy a room"),
    async leave() {
      const msg = callMessage(master, net.worldPath, "Leave", []);
      await simulateAll([msg]);
      // every play session of this world goes in the same approval, including ones whose key is lost
      const out = await manager.revoke([msg], "warren: leave the Warren and revoke its play sessions");
      return out ? linesOf(out) : [];
    },
    async disconnect(revoke) {
      // The key is never dropped while its session may still be live (WS-6): without a revoke it stays in
      // this browser (to resume, or revoke later); a revoke forgets it only once it landed.
      try {
        if (revoke) await manager.revoke();
      } finally {
        await adena.disconnect();
      }
    },
  };
  await manager.restore().catch((e: unknown) => {
    // a chain hiccup while checking: start without a session; the Grant dialog will offer one
    if (!(e instanceof WarrenTxError)) throw e;
    hooks.onSession({ s: "none" } satisfies SessionView);
  });
  return { control, account, notice: adena.notice };
}

/** This browser's burner for `net`, if it has one. */
export async function loadBurner(net: Network): Promise<BurnerWallet | null> {
  const { rpc, vault } = chain(net);
  return BurnerWallet.load(rpc, await vault, net);
}

/** Make a burner: 24 fresh words, kept in the vault. */
export async function createBurner(net: Network): Promise<BurnerWallet> {
  const { rpc, vault } = chain(net);
  return BurnerWallet.create(rpc, await vault, net);
}

/** The control over a burner (it is its own master: no session, no approvals). */
export function burnerControl(net: Network, burner: BurnerWallet, hooks: PlayHooks): PlayControl {
  const { rpc, vault } = chain(net);
  const master = burner.address;
  const port: PlayPort = {
    mode: "burner", master, session: null, wallet: burner.commandSigner(), allowanceLeft: () => null,
    lookup: (hash) => rpc.txByHash(hash),
  };
  hooks.onSession({ s: "none" });
  const noSessions = (): Promise<never> => Promise.reject(new WarrenTxError({ code: "unsupported", message: "A burner key plays without sessions: it signs every command itself." }));

  async function masterCall(func: string, args: readonly string[], send = "", memo = `warren: ${func.toLowerCase()}`, maxDeposit?: string): Promise<TxOutcome> {
    const msg = worldCall(master, net, func, args, send, maxDeposit);
    await burner.simulate([msg]);
    return burner.send([msg], memo);
  }

  return {
    wallet: "burner",
    adapter: burner,
    port,
    master,
    grantsSessions: false,
    async balance() {
      return (await rpc.account(master))?.ugnot ?? null;
    },
    async previewJoin(name) {
      return costOf(rpc, await burner.simulate([joinMessage(master, net.worldPath, name)]));
    },
    async join(name) {
      const out = await burner.send([joinMessage(master, net.worldPath, name)], "warren: join");
      return { lines: linesOf(out), granted: false, twoApprovals: false };
    },
    grant: noSessions,
    revoke: noSessions,
    orphans: () => Promise.resolve(0),
    refresh: () => Promise.resolve({ s: "none" }),
    useWalletMode: () => undefined,
    useSessionMode: () => undefined,
    masterCall,
    async previewDeploy(pkg): Promise<DeployCost> {
      const sim = await burner.simulate([deployMessage(master, pkg)]);
      const [cost, price] = await Promise.all([costOf(rpc, sim), rpc.gasPrice()]);
      return { gasUsed: sim.gasUsed, feeUgnot: cost.feeUgnot, depositUgnot: sim.depositUgnot, bytes: cost.bytes, price };
    },
    deploy: (pkg) => burner.send([deployMessage(master, pkg)], "warren: deploy a room"),
    async leave() {
      return linesOf(await masterCall("Leave", [], "", "warren: leave the Warren"));
    },
    disconnect: () => burner.disconnect(),
    async burnerWords() {
      const got = await (await vault).loadBurner(net.chainId);
      if (!got) throw new WarrenTxError({ code: "unknown", message: "This browser no longer holds the burner key." });
      return got.mnemonic;
    },
    async forgetBurner() {
      await (await vault).remove(burnerId(net.chainId));
    },
  };
}
