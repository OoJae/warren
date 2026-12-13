// The Adena wallet adapter (docs/design-web.md §3.6, §4.3): connect with
// AddEstablish, put Adena on Warren's network (SwitchNetwork, AddNetwork
// when Adena does not know it), read the account, and sign through
// DoContract. Every DoContract names the network, so Adena switches before
// it asks; its answer only says the tx passed CheckTx, so the signer looks
// the tx up by hash and reports what the block says.

import {
  type AdenaMessage, type MasterSigner, type Rpc, type Simulation, type TxOutcome, WarrenTxError, adenaSigner,
  mapAdenaFailure, simulateUnsigned,
} from "@warren/session-signer";
import type { Network } from "../config/networks.ts";
import {
  type AdenaResponse, type InjectedAdena, asResponse, readAccount, readNetwork, succeeded, waitForAdena,
} from "../wallet/adenaApi.ts";
import type { CommandSigner, MasterAccount, WalletAdapter } from "../wallet/types.ts";

/** The name Adena shows in its connection pop-up. */
export const APP_NAME = "Warren";

export interface AdenaOptions {
  /** how long to wait for the extension's injection (§3.6: 2 s) */
  readonly waitMs?: number;
  /** tx lookup by hash after Adena's answer */
  readonly pollMs?: number;
  readonly waitTxMs?: number;
}

function sameRpc(a: string, b: string): boolean {
  const norm = (u: string): string => {
    try {
      const x = new URL(u);
      const port = x.port || (x.protocol === "https:" ? "443" : "80");
      return `${x.protocol}//${x.hostname.replace(/^localhost$/, "127.0.0.1")}:${port}`;
    } catch {
      return u;
    }
  };
  return norm(a) === norm(b);
}

/** A failed connection step, in plain words. */
function connectError(r: AdenaResponse, what: string): WarrenTxError {
  switch (r.type) {
    case "CONNECTION_REJECTED":
      return new WarrenTxError({ code: "rejected", message: "You declined the connection in Adena." });
    case "SWITCH_NETWORK_REJECTED":
    case "ADD_NETWORK_REJECTED":
      return new WarrenTxError({ code: "rejected", message: `You declined ${what} in Adena. Warren plays on its own network only.` });
    case "WALLET_LOCKED":
      return new WarrenTxError({ code: "wallet-locked", message: "Unlock Adena and try again." });
    case "NO_ACCOUNT":
      return new WarrenTxError({ code: "not-connected", message: "Adena has no account yet. Create or import one, then try again." });
    case "UNSUPPORTED_TYPE":
      return new WarrenTxError({ code: "unsupported", message: "Adena refused while a session account is selected in it. Select your main account in Adena and try again." });
    default: {
      const e = mapAdenaFailure(r);
      return e.code === "unknown" ? new WarrenTxError({ code: "not-connected", action: "reconnect", message: `Adena could not ${what}.`, detail: `${r.type} ${String(r.code)}` }) : e;
    }
  }
}

export class AdenaWallet implements WalletAdapter {
  readonly kind = "adena" as const;
  readonly grantsSessions = true;
  private api: InjectedAdena | null = null;
  private net: Network | null = null;
  private acct: MasterAccount | null = null;
  private signerCache: MasterSigner | null = null;
  private listeners = new Set<(e: { kind: "account" | "network"; value: string }) => void>();
  private subscribed = false;
  /** a note for the terminal after connecting (e.g. Adena's node differs from ours) */
  notice: string | null = null;

  private readonly rpc: Rpc;
  private readonly opts: AdenaOptions;

  constructor(rpc: Rpc, opts: AdenaOptions = {}) {
    this.rpc = rpc;
    this.opts = opts;
  }

  private need(): InjectedAdena {
    if (!this.api) throw new WarrenTxError({ code: "not-connected", action: "reconnect", message: "Adena is not connected." });
    return this.api;
  }

  async connect(net: Network): Promise<MasterAccount> {
    const api = await waitForAdena(this.opts.waitMs ?? 2000);
    if (!api) throw new WarrenTxError({ code: "not-connected", message: "Adena isn't installed in this browser. Get it at adena.app, then reload." });
    this.api = api;
    this.net = net;
    this.notice = null;
    let r = asResponse(await api.AddEstablish(APP_NAME, [net.chainId]));
    if (r.type === "UNADDED_NETWORK") {
      await this.addNetwork(net);
      r = asResponse(await api.AddEstablish(APP_NAME, [net.chainId]));
    }
    if (!succeeded(r) && r.type !== "ALREADY_CONNECTED") throw connectError(r, "connect");
    await this.ensureNetwork(net);
    this.subscribe();
    return this.account();
  }

  private async addNetwork(net: Network): Promise<void> {
    const api = this.need();
    if (!api.AddNetwork) throw new WarrenTxError({ code: "unsupported", message: `This Adena cannot add ${net.label}. Add it in Adena's settings (chain ${net.chainId}, ${net.rpcUrl}).` });
    const r = asResponse(await api.AddNetwork({ chainId: net.chainId, chainName: `Warren ${net.label}`, rpcUrl: net.rpcUrl }));
    if (!succeeded(r) && r.type !== "NETWORK_ALREADY_EXISTS") throw connectError(r, `to add ${net.label}`);
  }

  /** Put Adena on `net` (switch, adding it first when Adena does not know it). */
  private async ensureNetwork(net: Network): Promise<void> {
    const api = this.need();
    if (!api.GetNetwork || !api.SwitchNetwork) return; // older Adena: DoContract's networkInfo still switches
    let cur = readNetwork(asResponse(await api.GetNetwork()));
    if (cur?.chainId !== net.chainId) {
      let s = asResponse(await api.SwitchNetwork(net.chainId));
      if (s.type === "UNADDED_NETWORK") {
        await this.addNetwork(net);
        s = asResponse(await api.SwitchNetwork(net.chainId));
      }
      if (!succeeded(s) && s.type !== "REDUNDANT_CHANGE_REQUEST") throw connectError(s, `switch to ${net.label}`);
      cur = readNetwork(asResponse(await api.GetNetwork()));
    }
    if (cur && cur.rpcUrl !== "" && !sameRpc(cur.rpcUrl, net.rpcUrl)) {
      this.notice = `Adena sends your approvals through ${cur.rpcUrl}; Warren reads ${net.rpcUrl}. Both must be the same chain (${net.chainId}).`;
    }
  }

  async account(): Promise<MasterAccount> {
    const api = this.need();
    const r = asResponse(await api.GetAccount());
    const a = readAccount(r);
    if (!a) throw succeeded(r) ? new WarrenTxError({ code: "unknown", message: "Adena returned an account Warren could not read." }) : connectError(r, "share your account");
    // Adena reports the master even when a session account is selected in it.
    let pub = a.pubKeyB64;
    let balance = a.ugnot;
    const onChain = await this.rpc.account(a.address).catch(() => null);
    if (onChain) {
      pub ??= onChain.pubKeyB64;
      balance = onChain.ugnot;
    }
    if (this.acct && this.acct.address !== a.address) this.signerCache = null;
    this.acct = { address: a.address, pubKeyB64: pub, balance, chainId: this.net?.chainId ?? a.chainId };
    return this.acct;
  }

  /** The master signer over DoContract (cached per account). */
  master(): MasterSigner {
    const api = this.need();
    const net = this.net;
    const acct = this.acct;
    if (!net || !acct) throw new WarrenTxError({ code: "not-connected", action: "reconnect", message: "Adena is not connected." });
    this.signerCache ??= adenaSigner(api, {
      rpc: this.rpc, chainId: net.chainId, rpcUrl: net.rpcUrl, address: acct.address, pubKeyB64: acct.pubKeyB64,
      ...(this.opts.pollMs !== undefined ? { pollMs: this.opts.pollMs } : {}),
      ...(this.opts.waitTxMs !== undefined ? { waitMs: this.opts.waitTxMs } : {}),
    });
    return this.signerCache;
  }

  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome> {
    return this.master().send(msgs, memo);
  }

  /** Simulate as the master without a signature; a blind estimate when Adena has not shared a public key. */
  async simulate(msgs: readonly AdenaMessage[]): Promise<Simulation | null> {
    const pub = this.acct?.pubKeyB64 ?? null;
    if (pub === null) return null;
    return simulateUnsigned(this.rpc, msgs, pub);
  }

  /** The pipeline's signer for master-only commands and wallet mode: one Adena approval each. */
  commandSigner(): CommandSigner {
    return {
      route: "master",
      label: "Adena",
      asks: true,
      // Without a public key the chain cannot simulate; Adena simulates before it asks, and max_deposit caps storage.
      simulate: async (msg) => (await this.simulate([msg])) ?? { gasUsed: 0n, events: [], depositUgnot: 0n },
      send: (msg, _sim, memo) => this.send([msg], memo === "" ? "warren" : memo),
    };
  }

  private subscribe(): void {
    const api = this.need();
    if (this.subscribed || !api.On) return;
    this.subscribed = true;
    const emit = (kind: "account" | "network") => (value: unknown): void => {
      const v = typeof value === "string" ? value : "";
      this.signerCache = null;
      this.listeners.forEach((cb) => { cb({ kind, value: v }); });
    };
    api.On("changedAccount", emit("account"));
    api.On("changedNetwork", emit("network"));
  }

  onChange(cb: (e: { kind: "account" | "network"; value: string }) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  disconnect(): Promise<void> {
    // Adena has no disconnect call; the site stays in its Connected Apps list.
    this.listeners.clear();
    this.signerCache = null;
    this.acct = null;
    return Promise.resolve();
  }
}
