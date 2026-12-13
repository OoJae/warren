// The session in words (docs/design-web.md §5.9): the chip's one line and
// tone, and the session panel's durations. Pure, so it is unit-tested.

import { gnot } from "@warren/session-signer/core";
import type { PlayMode } from "../wallet/types.ts";
import type { SessionNumbers, SessionView } from "./types.ts";

export type Tone = "moss" | "gold" | "ember" | "crystal" | "stone";

/** "6d 23h", "3h 5m", "42m", "under a minute" */
export function span(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${String(d)}d ${String(h)}h`;
  if (h > 0) return `${String(h)}h ${String(m)}m`;
  return `${String(m)}m`;
}

/** GNOT to two decimals, rounded down so the chip never overstates: 4908500n → "4.9". */
export function gnotShort(ugnot: bigint): string {
  if (ugnot > 0n && ugnot < 10_000n) return "<0.01";
  return gnot(ugnot - (ugnot % 10_000n));
}

/** Chain time now, from a reading taken at `readAt` (chain clocks, not the device's). */
export function chainNowOf(info: SessionNumbers, nowMs: number): number {
  return info.chainNow + Math.max(0, Math.floor((nowMs - info.readAt) / 1000));
}

/** Allowance left now: refilled once its period has passed. */
export function leftNow(info: SessionNumbers, nowMs: number): bigint {
  return info.refillsAt !== null && chainNowOf(info, nowMs) >= info.refillsAt ? info.spendLimit : info.left;
}

export interface ChipState {
  readonly text: string;
  readonly tone: Tone;
  /** a short label for narrow screens */
  readonly short: string;
}

/** The chip: "● 4.21 GNOT left today · 6d 23h" (moss); gold under 20 % or 1 h; ember when it cannot play. */
export function chipState(mode: PlayMode | null, view: SessionView, nowMs: number): ChipState {
  if (mode === "burner") return { text: "Burner key", short: "Burner", tone: "crystal" };
  if (mode === "mock") return { text: "Mock wallet", short: "Mock", tone: "crystal" };
  if (mode === "wallet") return { text: "Wallet mode: every command asks Adena", short: "Wallet", tone: "stone" };
  switch (view.s) {
    case "granting": return { text: "Waiting for Adena…", short: "Granting", tone: "gold" };
    case "revoking": return { text: "Revoking…", short: "Revoking", tone: "gold" };
    case "none": return { text: "No play session", short: "No session", tone: "ember" };
    case "stale": return {
      text: view.why === "expired" ? "Session expired" : view.why === "revoked" ? "Session revoked" : "Session unusable",
      short: view.why === "expired" ? "Expired" : "Revoked", tone: "ember",
    };
    case "active": {
      const i = view.info;
      const left = leftNow(i, nowMs);
      const until = i.expiresAt - chainNowOf(i, nowMs);
      if (until <= 0) return { text: "Session expired", short: "Expired", tone: "ember" };
      if (left === 0n) return { text: `Allowance used up · ${span(until)}`, short: "0 GNOT", tone: "ember" };
      const low = left * 5n < i.spendLimit || until < 3600;
      return { text: `${gnotShort(left)} GNOT left today · ${span(until)}`, short: `${gnotShort(left)} GNOT`, tone: low ? "gold" : "moss" };
    }
  }
}
