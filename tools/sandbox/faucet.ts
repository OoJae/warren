// The sandbox's faucet: a small drip of sandbox GNOT to an address that
// has less than one drip, from a key that holds only the faucet's float
// (funded at genesis; the admin's funds are a separate key). Limits, all
// cleared by the nightly reset, which also refills the float:
//
//   - per address: dripsPerAddress drips;
//   - per client (IP address, an IPv6 /64): dripsPerClient drips, at least
//     dripGapSec seconds apart;
//   - never to the admin, the faucet itself or gnodev's public test1;
//   - one send at a time, at most 16 waiting.
//
// There is no captcha: a client with many addresses (many IPv4 hosts, or
// many /64s) can take many drips. The float bounds what the faucet can lose
// in a day, and so how much a spammer can store on the chain with it:
// storage costs 100 ugnot a byte, so each GNOT given out pays for at most
// 10,000 bytes of state.

import { isAddress } from "./address.ts";
import { Tally } from "./ratelimit.ts";

export interface DripResult {
  readonly ok: boolean;
  /** HTTP status to answer with */
  readonly status: number;
  readonly message: string;
  readonly hash?: string;
  readonly ugnot?: string;
  readonly retryAfterSec?: number;
}

export interface FaucetOptions {
  readonly dripUgnot: bigint;
  readonly dripsPerAddress: number;
  readonly dripsPerClient: number;
  readonly dripGapSec: number;
  /** addresses never funded */
  readonly reserved: ReadonlySet<string>;
  /** an account's ugnot */
  readonly balanceOf: (address: string) => Promise<bigint>;
  /** sends ugnot from the faucet key; one call at a time */
  readonly send: (to: string, ugnot: bigint) => Promise<{ ok: boolean; hash: string; detail: string }>;
  readonly now?: () => number;
  readonly maxQueue?: number;
}

export class Faucet {
  private readonly o: FaucetOptions;
  private readonly byAddress = new Tally();
  private readonly byClient = new Tally();
  private readonly lastByClient = new Map<string, number>();
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  /** drips sent since the reset */
  sent = 0;
  /** ugnot sent since the reset */
  given = 0n;
  /** false while the chain is being reset */
  open = true;

  constructor(o: FaucetOptions) {
    this.o = o;
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  /** The chain was reset: every count starts again. */
  clear(): void {
    this.byAddress.clear();
    this.byClient.clear();
    this.lastByClient.clear();
    this.sent = 0;
    this.given = 0n;
  }

  /** One drip to `address` for `client`. */
  async drip(address: string, client: string): Promise<DripResult> {
    const a = address.trim();
    if (!this.open) return { ok: false, status: 503, message: "The sandbox is being reset; try again in a few minutes.", retryAfterSec: 300 };
    if (!isAddress(a)) return { ok: false, status: 400, message: "That is not a gno.land address (g1 and 38 more characters, with a valid checksum)." };
    if (this.o.reserved.has(a)) return { ok: false, status: 403, message: "That address is not funded by the faucet." };
    if (this.byAddress.get(a) >= this.o.dripsPerAddress) {
      return { ok: false, status: 429, message: "This address has had its drip since the last reset. The sandbox is wiped nightly; it can have another after that." };
    }
    if (this.byClient.get(client) >= this.o.dripsPerClient) {
      return { ok: false, status: 429, message: `You have had ${String(this.o.dripsPerClient)} drips since the last reset; more after the nightly reset.` };
    }
    const last = this.lastByClient.get(client);
    const gapMs = this.o.dripGapSec * 1000;
    if (last !== undefined && this.now() - last < gapMs) {
      const wait = Math.ceil((gapMs - (this.now() - last)) / 1000);
      return { ok: false, status: 429, message: `One drip per ${String(this.o.dripGapSec)} seconds; try again in ${String(wait)} s.`, retryAfterSec: wait };
    }
    if (this.waiting >= (this.o.maxQueue ?? 16)) return { ok: false, status: 503, message: "The faucet is busy; try again in a minute.", retryAfterSec: 60 };

    // counted now, so that parallel requests cannot pass the same check; given back if the send fails
    this.byAddress.add(a);
    this.byClient.add(client);
    this.lastByClient.set(client, this.now());
    const undo = (): void => {
      this.byAddress.add(a, -1);
      this.byClient.add(client, -1);
    };
    this.waiting++;
    const job = this.queue.then(async (): Promise<DripResult> => {
      const have = await this.o.balanceOf(a);
      if (have >= this.o.dripUgnot) {
        undo();
        return { ok: false, status: 409, message: `That address already holds ${have.toString()} ugnot, at least one drip.` };
      }
      const r = await this.o.send(a, this.o.dripUgnot);
      if (!r.ok) {
        undo();
        const empty = /insufficient (funds|coins)/iu.test(r.detail);
        return empty
          ? { ok: false, status: 503, message: "The faucet's float is spent until the nightly reset refills it." }
          : { ok: false, status: 502, message: "The send failed; try again later." };
      }
      this.sent++;
      this.given += this.o.dripUgnot;
      return { ok: true, status: 200, message: `Sent ${this.o.dripUgnot.toString()} ugnot.`, hash: r.hash, ugnot: this.o.dripUgnot.toString() };
    });
    this.queue = job.catch(() => undefined).finally(() => { this.waiting--; });
    try {
      return await job;
    } catch (e) {
      undo();
      return { ok: false, status: 502, message: `The send failed: ${String(e).slice(0, 120)}` };
    }
  }
}
