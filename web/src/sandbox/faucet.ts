// The sandbox's faucet (tools/sandbox/README.md, "The faucet"): POST
// <rpcUrl>/faucet with the burner's address, and the answer in words. It
// answers only the sites its operator lists (SANDBOX_FAUCET_ORIGINS); a
// browser on any other site gets no readable answer at all, or a 403.

import { clean } from "../text/sanitize.ts";
import { sandboxUrl } from "./health.ts";

export interface FaucetAnswer {
  readonly ok: boolean;
  readonly status: number;
  /** the sandbox's own words, or ours when it gave none */
  readonly message: string;
  readonly hash: string | null;
  /** seconds to wait before asking again (Retry-After), when it said */
  readonly retryAfterSec: number | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Retry-After in seconds: delta-seconds or an HTTP date; null when absent, unreadable or not in the future. */
export function retryAfterOf(v: string | null, now = Date.now()): number | null {
  if (v === null) return null;
  const t = v.trim();
  if (/^\d{1,7}$/u.test(t)) return Number(t);
  const at = Date.parse(t);
  if (Number.isNaN(at)) return null;
  const s = Math.ceil((at - now) / 1000);
  return s > 0 ? s : null;
}

/** Words for an answer that carried none of the sandbox's own. */
function fallback(status: number): string {
  if (status === 403) return "The sandbox's faucet does not answer this site.";
  if (status === 429) return "Too many faucet requests from here for now.";
  if (status === 503) return "The sandbox is being reset, or its faucet is busy.";
  return `The faucet answered HTTP ${String(status)}.`;
}

/** Ask the sandbox's faucet for a drip to `address`. Never throws. */
export async function askFaucet(rpcUrl: string, address: string, fetchFn: typeof fetch = (i, o) => fetch(i, o), timeoutMs = 45_000): Promise<FaucetAnswer> {
  const ctl = new AbortController();
  const timer = setTimeout(() => { ctl.abort(); }, timeoutMs);
  let res: Response;
  try {
    res = await fetchFn(sandboxUrl(rpcUrl, "faucet"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ address }),
      cache: "no-store",
      signal: ctl.signal,
    });
  } catch {
    clearTimeout(timer);
    // a CORS refusal looks just like a dead server from here: the browser gives the page nothing to read
    return {
      ok: false, status: 0, hash: null, retryAfterSec: null,
      message: "The sandbox's faucet did not answer this page. It may be down, or it may not list this site among those it answers.",
    };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // answered below from the status alone
  } finally {
    clearTimeout(timer);
  }
  const b = isRecord(body) ? body : {};
  // the sandbox's words, shown as text only: one line, no controls, at most 300 bytes
  const said = typeof b["message"] === "string" ? clean(b["message"], 300).trim() : "";
  const hash = typeof b["hash"] === "string" && /^[A-Za-z0-9+/=_-]{1,128}$/u.test(b["hash"]) ? b["hash"] : null;
  // Retry-After is readable across origins only if the sandbox exposes it (Access-Control-Expose-Headers)
  return {
    ok: res.ok && b["ok"] === true,
    status: res.status,
    message: said !== "" ? said : res.ok ? "The faucet sent it." : fallback(res.status),
    hash,
    retryAfterSec: res.ok ? null : retryAfterOf(res.headers.get("retry-after")),
  };
}
