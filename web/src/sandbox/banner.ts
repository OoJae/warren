// What the sandbox banner says (docs/design-web.md §3.3): that the chain is
// wiped nightly and when next; that it is being reset, while /health says it
// is not up or the RPC answers 503; and, once it is up on another chain than
// the one this page booted on, that a reload is needed. A pure function of
// what the page knows, so every state is unit-tested.

import type { SandboxHealth } from "./health.ts";

export type BannerKind = "wipe" | "resetting" | "down" | "reset" | "quiet";

export interface BannerView {
  readonly kind: BannerKind;
  readonly text: string;
  /** shorter words for a narrow screen */
  readonly short: string;
  /** offer the Reload button */
  readonly reload: boolean;
}

export interface BannerInput {
  /** /health at boot: this page's chain */
  readonly boot: SandboxHealth;
  /** the last /health read, if any since boot */
  readonly latest: SandboxHealth | null;
  /** the last /health poll failed */
  readonly unreachable: boolean;
  /** the RPC answered 503 since the last /health read */
  readonly rpc503: boolean;
  readonly now: Date;
}

/** "4 h 12 min", "7 min", "under a minute". */
export function inWords(ms: number): string {
  if (ms < 60_000) return "under a minute";
  const min = Math.round(ms / 60_000);
  const h = Math.floor(min / 60);
  return h > 0 ? `${String(h)} h ${String(min % 60)} min` : `${String(min)} min`;
}

/** "04:00 UTC". */
export function utcTime(d: Date): string {
  return `${d.toISOString().slice(11, 16)} UTC`;
}

/**
 * Whether the sandbox now runs another chain than the page booted on: a new
 * chain id, or (a sandbox that keeps one chain id) a later reset.
 */
export function wasReset(boot: SandboxHealth, now: SandboxHealth): boolean {
  return now.chainId !== boot.chainId || (now.lastReset !== null && now.lastReset !== boot.lastReset);
}

export function bannerView(i: BannerInput): BannerView {
  const h = i.latest ?? i.boot;
  if (h.phase === "up" && !i.rpc503 && wasReset(i.boot, h)) {
    return {
      kind: "reset", reload: true,
      text: "The sandbox was reset. Reload to play on the new chain.",
      short: "The sandbox was reset.",
    };
  }
  if (h.phase === "failed") {
    return {
      kind: "down", reload: false,
      text: "The sandbox is down: its last reset did not finish. It tries again by itself.",
      short: "The sandbox is down.",
    };
  }
  if (h.phase !== "up" || i.rpc503) {
    return {
      kind: "resetting", reload: false,
      text: "The sandbox is being reset: the chain is wiped and the Warren launched again. Back in a few minutes.",
      short: "The sandbox is being reset.",
    };
  }
  const next = h.nextReset;
  const when = next !== null ? `${utcTime(next)}, in ${inWords(next.getTime() - i.now.getTime())}` : null;
  const lead = i.unreachable ? "The sandbox is not answering just now. " : "";
  return {
    kind: i.unreachable ? "quiet" : "wipe", reload: false,
    text: `${lead}A throwaway chain, wiped every night with everything on it${when !== null ? `: next wipe ${when}` : ""}.`,
    short: when !== null ? `Wiped nightly: next ${when}.` : "Wiped nightly.",
  };
}
