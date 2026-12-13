// Where notices go: stdout, a Discord-compatible webhook, or a generic JSON
// webhook. A sink throws when a delivery fails; the notifier keeps the
// notice and tries again later.

import { plainText } from "@warren/feed";
import type { SinkConfig } from "./config.ts";
import { discordPayload } from "./discord.ts";
import type { Notice, Part } from "./notice.ts";

export interface Sink {
  readonly name: string;
  send(n: Notice): Promise<void>;
}

/** One line of plain text: players' words without controls or terminal escapes. */
export function plainLine(parts: readonly Part[]): string {
  return parts.map((p) => ("t" in p ? p.t : plainText(p.u, p.max ?? 200))).join("");
}

/** The generic webhook's body: the event, with every string from the chain cleaned and capped. */
export function jsonPayload(n: Notice): Record<string, unknown> {
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(n.attrs)) attrs[plainText(k, 32)] = plainText(v, 500);
  return {
    id: n.id,
    type: n.type,
    subscription: n.subscription,
    headline: n.headline,
    text: plainLine(n.parts),
    attrs,
    room: n.room,
    height: n.height,
    tx: n.tx,
    caller: n.caller,
    url: n.url,
  };
}

export class HttpError extends Error {
  readonly status: number;
  /** ms to wait before trying again, when the server said (Discord's retry_after) */
  readonly retryAfterMs: number | undefined;
  constructor(status: number, message: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

async function post(url: string, body: unknown, headers: Readonly<Record<string, string>>, fetchFn: typeof fetch): Promise<void> {
  const r = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
    redirect: "error",
  });
  if (r.ok) return;
  let retry: number | undefined;
  if (r.status === 429) {
    const j = (await r.json().catch(() => ({}))) as { retry_after?: unknown };
    const ra = Number(j.retry_after ?? r.headers.get("retry-after") ?? NaN);
    if (Number.isFinite(ra)) retry = Math.ceil(ra * 1000);
  }
  // The response body is the server's; it is not echoed.
  throw new HttpError(r.status, `HTTP ${String(r.status)}`, retry);
}

/** Where a URL points, without its path: webhook URLs carry their secret in the path. */
export function redact(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}/...`;
  } catch {
    return "(bad url)";
  }
}

export function makeSink(name: string, c: SinkConfig, o: { fetch?: typeof fetch; out?: (s: string) => void } = {}): Sink {
  const fetchFn = o.fetch ?? fetch;
  switch (c.type) {
    case "stdout": {
      const out = o.out ?? ((s: string) => process.stdout.write(s));
      return {
        name,
        send: (n) => {
          out(`[h${String(n.height)}] ${n.headline}: ${plainLine(n.parts)}${n.url !== null ? ` ${n.url}` : ""} (tx ${n.tx})\n`);
          return Promise.resolve();
        },
      };
    }
    case "discord":
      return { name, send: (n) => post(c.url, discordPayload(n, c.username), {}, fetchFn) };
    case "webhook":
      return { name, send: (n) => post(c.url, jsonPayload(n), c.headers ?? {}, fetchFn) };
  }
}
