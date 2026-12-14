// Who may have a pass, and when. A client is an IP address (an IPv6 one by
// its /64), never stored as such: the pool keeps an HMAC of it, keyed by a
// secret derived from the sponsor's treasury key (pool.ts clientSalt). The
// ids are pseudonymous: the state file alone does not give an address back,
// but whoever also holds the sponsor file could recover an IPv4 client by
// trying all 2^32 addresses.

import { createHmac } from "node:crypto";

export interface ClientRecord {
  /** ms since epoch of the last pass this client got */
  lastIssue: number;
  /** ms since epoch until which this client gets no pass; 0 for none */
  bannedUntil: number;
  /** why it was banned, in a few words */
  bannedFor: string;
}

export interface Refusal {
  readonly code: "rate-limited" | "banned" | "has-pass";
  readonly message: string;
  readonly retryAfterSec: number;
}

/** "203.0.113.7" stays; "::ffff:203.0.113.7" becomes the IPv4; an IPv6 address becomes its /64 ("2001:db8:1:2::/64"). */
export function normalizeIp(ip: string): string {
  const s = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(s);
  if (mapped?.[1]) return mapped[1];
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(s)) return s;
  if (!s.includes(":")) return s;
  // Expand "::" so the first four groups are the network.
  const [head = "", tail = ""] = s.split("::");
  const h = head === "" ? [] : head.split(":");
  const t = s.includes("::") ? (tail === "" ? [] : tail.split(":")) : [];
  const groups = s.includes("::") ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/u, "")).join(":")}::/64`;
}

export function clientId(salt: string, ip: string): string {
  return createHmac("sha256", salt).update(normalizeIp(ip)).digest("hex").slice(0, 24);
}

/** Why this client may not have a pass now, or null. */
export function refusal(rec: ClientRecord | undefined, nowMs: number, perClientSec: number, hasLivePass: boolean): Refusal | null {
  if (rec && rec.bannedUntil > nowMs) {
    return { code: "banned", message: `This connection gets no guest pass until later (${rec.bannedFor}).`, retryAfterSec: Math.ceil((rec.bannedUntil - nowMs) / 1000) };
  }
  if (hasLivePass) return { code: "has-pass", message: "This connection already holds a guest pass. Return it first, or let it expire.", retryAfterSec: 60 };
  if (rec && nowMs - rec.lastIssue < perClientSec * 1000) {
    const wait = Math.ceil((rec.lastIssue + perClientSec * 1000 - nowMs) / 1000);
    return { code: "rate-limited", message: `One guest pass per connection every ${span(perClientSec)}. Try again later.`, retryAfterSec: wait };
  }
  return null;
}

/** "6 h", "10 min". */
function span(sec: number): string {
  return sec >= 3600 ? `${String(Math.round(sec / 3600))} h` : `${String(Math.max(1, Math.round(sec / 60)))} min`;
}

/** The UTC day of a time, "2026-12-14". */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
