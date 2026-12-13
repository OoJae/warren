// The mock wallet (dev builds and e2e only): a WalletAdapter and a signer
// whose transport is a function the test harness injects as
// window.__warrenMock (Playwright exposeBinding → gnokey against a local
// chain), or that a unit test passes in. Results come back in the chain's own
// shapes, so the real result parsing runs on them.

import {
  type AdenaMessage, GAS_MAX, type Simulation, type TxOutcome, WarrenTxError, depositOf, fromBase64, gasWantedFor,
  mapChainError, parseEvents, parseGnoResults,
} from "@warren/session-signer/core";
import type { Network } from "../config/networks.ts";
import type { CommandSigner, MasterAccount, PlayPort, WalletAdapter } from "./types.ts";

export type MockSim =
  | { readonly ok: true; readonly gasUsed: string; readonly events: unknown }
  | { readonly ok: false; readonly errorType: string | null; readonly log: string };

export type MockTx =
  | { readonly ok: true; readonly hash: string; readonly height: number; readonly data: string; readonly events: unknown; readonly gasUsed: string; readonly gasWanted: string }
  | { readonly ok: false; readonly errorType: string | null; readonly log: string };

/** JSON-safe (bigints travel as strings): it crosses a Playwright binding. */
export interface MockTransport {
  account(): Promise<{ readonly address: string }>;
  simulate(msg: AdenaMessage): Promise<MockSim>;
  send(msg: AdenaMessage, gasWanted: string, memo: string): Promise<MockTx>;
}

declare global {
  interface Window {
    __warrenMock?: MockTransport;
  }
}

/** The injected transport, only where a mock may run (dev and e2e builds). */
export function injectedMock(): MockTransport | null {
  const allowed = import.meta.env.DEV || import.meta.env.VITE_WARREN_MOCK === "1";
  if (!allowed || typeof window === "undefined") return null;
  return window.__warrenMock ?? null;
}

const big = (s: string): bigint => (/^\d{1,20}$/.test(s) ? BigInt(s) : 0n);

function outcomeOf(tx: Extract<MockTx, { ok: true }>, price = { gas: 1000n, amount: 1n }): TxOutcome {
  const events = parseEvents(tx.events);
  const gasWanted = big(tx.gasWanted);
  return {
    hash: tx.hash,
    height: tx.height,
    returns: tx.data === "" ? [] : parseGnoResults(fromBase64(tx.data)),
    events,
    gasUsed: big(tx.gasUsed),
    gasWanted,
    feeUgnot: (gasWanted * price.amount + price.gas - 1n) / price.gas,
    depositUgnot: depositOf(events),
  };
}

export class MockWallet implements WalletAdapter {
  readonly kind = "mock" as const;
  readonly grantsSessions = false;
  private readonly t: MockTransport;
  private chainId = "dev";
  private address = "";
  /** every message the mock was asked to sign, for tests */
  readonly sent: AdenaMessage[] = [];
  /** The mock signs every command itself, as the master, silently. */
  readonly signer: CommandSigner;

  constructor(t: MockTransport) {
    this.t = t;
    this.signer = {
      route: "master",
      label: "mock wallet",
      asks: false,
      simulate: async (msg) => {
        const r = await this.t.simulate(msg);
        if (!r.ok) throw mapChainError(r.errorType, r.log);
        const events = parseEvents(r.events);
        return { gasUsed: big(r.gasUsed), events, depositUgnot: depositOf(events) } satisfies Simulation;
      },
      send: (msg, sim, memo) => this.sendSized(msg, sim, memo),
    };
  }

  async connect(net: Network): Promise<MasterAccount> {
    this.chainId = net.chainId;
    return this.account();
  }

  async account(): Promise<MasterAccount> {
    const a = await this.t.account();
    this.address = a.address;
    return { address: a.address, pubKeyB64: null, balance: 0n, chainId: this.chainId };
  }

  private async sendOne(msg: AdenaMessage, gasWanted: bigint, memo: string): Promise<TxOutcome> {
    this.sent.push(msg);
    const r = await this.t.send(msg, gasWanted.toString(), memo);
    if (!r.ok) throw mapChainError(r.errorType, r.log);
    return outcomeOf(r);
  }

  /** §4.5: gas from the simulation; one retry with ×1.5 after running out, one after a low fee. */
  private async sendSized(msg: AdenaMessage, sim: Simulation, memo: string): Promise<TxOutcome> {
    let gas = gasWantedFor(sim.gasUsed);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.sendOne(msg, gas, memo);
      } catch (e) {
        if (!(e instanceof WarrenTxError) || attempt > 0) throw e;
        if (e.code === "out-of-gas") {
          const more = (gas * 3n) / 2n;
          gas = more > GAS_MAX ? GAS_MAX : more;
        } else if (e.code !== "insufficient-fee") {
          throw e;
        }
      }
    }
  }

  send(msgs: AdenaMessage[], memo: string): Promise<TxOutcome> {
    const first = msgs.at(0);
    if (msgs.length !== 1 || first === undefined) {
      return Promise.reject(new WarrenTxError({ code: "unsupported", message: "The mock wallet signs one message at a time." }));
    }
    return this.sendOne(first, 50_000_000n, memo);
  }

  onChange(): () => void {
    return () => undefined;
  }

  disconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** The port the pipeline plays through. */
  port(): PlayPort {
    return { mode: "mock", master: this.address, session: null, wallet: this.signer, allowanceLeft: () => null };
  }
}
