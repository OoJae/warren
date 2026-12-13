// The notifier's loop body: a batch of transactions in, notices out, the
// state saved. Delivery is at least once and deduplicated: a notice is
// recorded as delivered when its sink accepts it, the state is saved after
// every transaction that sent something and after every batch, and an event
// read again after a restart finds its deliveries recorded. A sink that
// fails gets the notice again later, with backoff, up to MAX_ATTEMPTS.

import { worldEvents, type Batch } from "@warren/feed";
import type { Matcher, Notice } from "./notice.ts";
import type { Sink } from "./sinks.ts";
import { HttpError } from "./sinks.ts";
import type { State } from "./state.ts";

export const MAX_ATTEMPTS = 8;

export interface NotifierOpts {
  readonly world: string;
  readonly now?: () => number;
  readonly log?: (s: string) => void;
}

export class Notifier {
  private readonly state: State;
  private readonly sinks: ReadonlyMap<string, Sink>;
  private readonly matcher: Matcher;
  private readonly world: string;
  private readonly now: () => number;
  private readonly log: (s: string) => void;
  /** deliveries made since start, by sink */
  readonly sent = new Map<string, number>();

  constructor(state: State, sinks: readonly Sink[], matcher: Matcher, o: NotifierOpts) {
    this.state = state;
    this.sinks = new Map(sinks.map((s) => [s.name, s]));
    this.matcher = matcher;
    this.world = o.world;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((s) => process.stderr.write(`notifier: ${s}\n`));
  }

  private async deliver(sinkName: string, notice: Notice): Promise<void> {
    const key = `${notice.id}|${sinkName}`;
    if (this.state.delivered.has(key)) return;
    if (this.state.pending.some((p) => p.key === key)) return;
    const sink = this.sinks.get(sinkName);
    if (sink === undefined) return;
    try {
      await sink.send(notice);
      this.state.delivered.add(key);
      this.sent.set(sinkName, (this.sent.get(sinkName) ?? 0) + 1);
    } catch (e) {
      const wait = e instanceof HttpError && e.retryAfterMs !== undefined ? e.retryAfterMs : 5_000;
      this.state.pending.push({ key, sink: sinkName, notice, attempts: 1, next: this.now() + wait });
      this.log(`${sinkName}: delivery of ${notice.type} at height ${String(notice.height)} failed (${errText(e)}); will retry`);
    }
  }

  /** Handle one batch and move the cursor past it. */
  async handle(b: Batch): Promise<void> {
    for (const tx of b.txs) {
      let any = false;
      for (const e of worldEvents(tx, this.world)) {
        for (const { sink, notice } of this.matcher.match(e)) {
          await this.deliver(sink, notice);
          any = true;
        }
      }
      if (any) await this.state.save();
    }
    this.state.cursor = Math.max(this.state.cursor, b.to);
    await this.retry();
    await this.state.save();
  }

  /** Try the pending deliveries that are due. */
  async retry(): Promise<void> {
    const now = this.now();
    const keep: typeof this.state.pending = [];
    for (const p of this.state.pending) {
      const sink = this.sinks.get(p.sink);
      if (sink === undefined || this.state.delivered.has(p.key)) continue;
      if (p.next > now) {
        keep.push(p);
        continue;
      }
      try {
        await sink.send(p.notice);
        this.state.delivered.add(p.key);
        this.sent.set(p.sink, (this.sent.get(p.sink) ?? 0) + 1);
      } catch (e) {
        p.attempts++;
        if (p.attempts >= MAX_ATTEMPTS) {
          this.log(`${p.sink}: gave up on ${p.notice.type} at height ${String(p.notice.height)} after ${String(p.attempts)} attempts (${errText(e)})`);
          continue;
        }
        const backoff = Math.min(15 * 60_000, 5_000 * 2 ** (p.attempts - 1));
        p.next = now + (e instanceof HttpError && e.retryAfterMs !== undefined ? Math.max(e.retryAfterMs, backoff) : backoff);
        keep.push(p);
      }
    }
    this.state.pending = keep;
  }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 120) : "failed";
}
