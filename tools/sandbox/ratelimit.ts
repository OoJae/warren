// Per-client limits: token buckets keyed by who is asking, and the rule for
// who that is. A client is its IP address; an IPv6 client is its /64,
// because one host usually holds a whole /64 and could otherwise take a
// fresh address for every request.

import { isIP } from "node:net";

export interface BucketSpec {
  /** tokens added per second */
  readonly rate: number;
  /** most tokens held */
  readonly burst: number;
}

/** Token buckets, one per key; idle full buckets are forgotten. */
export class Buckets {
  private readonly spec: BucketSpec;
  private readonly now: () => number;
  private readonly held = new Map<string, { tokens: number; at: number }>();

  constructor(spec: BucketSpec, now: () => number = Date.now) {
    this.spec = spec;
    this.now = now;
  }

  /** Takes `n` tokens for `key`; returns 0 when it could, else the seconds until it can. */
  take(key: string, n = 1): number {
    const t = this.now();
    const b = this.held.get(key) ?? { tokens: this.spec.burst, at: t };
    const tokens = Math.min(this.spec.burst, b.tokens + ((t - b.at) / 1000) * this.spec.rate);
    if (tokens >= n) {
      this.held.set(key, { tokens: tokens - n, at: t });
      this.sweep(t);
      return 0;
    }
    this.held.set(key, { tokens, at: t });
    return Math.max(1, Math.ceil((n - tokens) / this.spec.rate));
  }

  /** Gives back `n` tokens taken for `key` (for work that did not happen). */
  put(key: string, n = 1): void {
    const b = this.held.get(key);
    if (b !== undefined) b.tokens = Math.min(this.spec.burst, b.tokens + n);
  }

  /** Forgets every key: all buckets full again. */
  clear(): void {
    this.held.clear();
  }

  get size(): number {
    return this.held.size;
  }

  private lastSweep = 0;

  private sweep(t: number): void {
    if (t - this.lastSweep < 60_000) return;
    this.lastSweep = t;
    const full = (this.spec.burst / this.spec.rate) * 1000;
    for (const [k, b] of this.held) if (t - b.at > full) this.held.delete(k);
  }
}

/** Counts per key that only a reset clears (the faucet's per-day limits). */
export class Tally {
  private readonly counts = new Map<string, number>();

  get(key: string): number {
    return this.counts.get(key) ?? 0;
  }

  add(key: string, n = 1): void {
    const v = this.get(key) + n;
    if (v <= 0) this.counts.delete(key);
    else this.counts.set(key, v);
  }

  clear(): void {
    this.counts.clear();
  }
}

/** The client key for an IP address: IPv4 as is, IPv6 as its /64. */
export function clientKey(ip: string): string {
  let a = ip.trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(a);
  if (mapped?.[1] !== undefined) a = mapped[1];
  if (isIP(a) === 4) return a;
  if (isIP(a) !== 6) return "unknown";
  const [head = "", tail = ""] = a.toLowerCase().split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail === "" ? [] : tail.split(":");
  const groups = a.includes("::") ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/u, "")).join(":")}::/64`;
}

/** The IPv6 /48 a /64 client key is in, or "" for an IPv4 client: the faucet also counts drips per /48. */
export function prefix48(client: string): string {
  const m = /^([0-9a-f]{1,4}):([0-9a-f]{1,4}):([0-9a-f]{1,4}):[0-9a-f]{1,4}::\/64$/u.exec(client);
  return m === null ? "" : `${m[1] ?? ""}:${m[2] ?? ""}:${m[3] ?? ""}::/48`;
}

/** An address as a proxy writes it in X-Forwarded-For, without a port: "203.0.113.9:4711", "[2001:db8::1]:443". */
function bareAddress(s: string): string {
  const v6 = /^\[([^\]]+)\](?::\d+)?$/u.exec(s);
  if (v6?.[1] !== undefined) return v6[1];
  const v4 = /^(\d+\.\d+\.\d+\.\d+):\d+$/u.exec(s);
  return v4?.[1] ?? s;
}

/**
 * Who sent a request. With trustProxy, a request that comes from the local
 * host (the TLS terminator in front) is from the last address its
 * X-Forwarded-For names, the one that terminator added; otherwise it is the
 * socket's peer. Never trust X-Forwarded-For from anyone else: it is
 * whatever the client wrote.
 */
export function clientOf(peer: string | undefined, forwardedFor: string | string[] | undefined, trustProxy: boolean): string {
  const p = peer ?? "";
  if (trustProxy && isLoopback(p) && forwardedFor !== undefined) {
    const header = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
    const last = bareAddress(header.split(",").map((s) => s.trim()).filter((s) => s !== "").at(-1) ?? "");
    if (isIP(last.replace(/^::ffff:/iu, "")) !== 0) return clientKey(last);
  }
  return clientKey(p);
}

/** A peer on this host: the only one whose X-Forwarded-For is read, with trustProxy. */
export function isLoopback(peer: string | undefined): boolean {
  return peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
}
