// The instant-play burner (docs/design-web.md §2.3): a throwaway master key
// made in this browser for testnets, its 24 words in the vault. It signs
// every message itself, silently, through the same pipeline as a session.

import {
  type AdenaMessage, type KeyPair, type MasterSigner, type Rpc, type Simulation, type TxOutcome, type Vault,
  keyFromMnemonic, keySigner, newMnemonic,
} from "@warren/session-signer";
import type { Network } from "../config/networks.ts";
import type { CommandSigner, MasterAccount, WalletAdapter } from "../wallet/types.ts";

/** The burner moves past its funding screen at this balance (§2.3). */
export const BURNER_READY_UGNOT = 1_000_000n;

export class BurnerWallet implements WalletAdapter {
  readonly kind = "burner" as const;
  readonly grantsSessions = false;
  readonly address: string;
  private readonly rpc: Rpc;
  private readonly key: KeyPair;
  private readonly chainId: string;
  private readonly signer: MasterSigner;

  private constructor(rpc: Rpc, chainId: string, key: KeyPair) {
    this.rpc = rpc;
    this.chainId = chainId;
    this.key = key;
    this.address = key.address;
    this.signer = keySigner(rpc, chainId, key);
  }

  /** This browser's burner for `net`, or null when it has none. */
  static async load(rpc: Rpc, vault: Vault, net: Network): Promise<BurnerWallet | null> {
    const got = await vault.loadBurner(net.chainId);
    return got ? new BurnerWallet(rpc, net.chainId, got.key) : null;
  }

  /** A fresh 24-word key, kept in the vault as burner:<chainId>. */
  static async create(rpc: Rpc, vault: Vault, net: Network): Promise<BurnerWallet> {
    const words = newMnemonic();
    await vault.saveBurner(net.chainId, words);
    return new BurnerWallet(rpc, net.chainId, await keyFromMnemonic(words));
  }

  connect(): Promise<MasterAccount> {
    return this.account();
  }

  async account(): Promise<MasterAccount> {
    const a = await this.rpc.account(this.address);
    return { address: this.address, pubKeyB64: a?.pubKeyB64 ?? null, balance: a?.ugnot ?? 0n, chainId: this.chainId };
  }

  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome> {
    return this.signer.send(msgs, memo);
  }

  simulate(msgs: readonly AdenaMessage[]): Promise<Simulation> {
    return this.signer.simulate(msgs);
  }

  commandSigner(): CommandSigner {
    return {
      route: "master",
      label: "burner",
      asks: false,
      simulate: (msg) => this.signer.simulate([msg]),
      // keySigner re-simulates and sizes gas itself (×1.2 + 500k), with its own retries.
      send: (msg, _sim, memo) => this.signer.send([msg], memo),
    };
  }

  onChange(): () => void {
    return () => undefined;
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** The public half, for the vault id check. */
  get pub(): Uint8Array {
    return this.key.pub;
  }
}
