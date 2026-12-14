// The ghost trial in the terminal (docs/design-web.md §1.3): which of a
// ghost's commands become a trial, the words around one, and the label every
// trial line carries. The trial itself (src/play/trial.ts) comes with the
// play engine on the first command that needs it, never at first paint.

import type { WarrenTxError } from "@warren/session-signer/core";
import { GHOST_NUDGE } from "../command/ghost.ts";
import type { Cmd } from "../command/grammar.ts";
import { clean } from "../text/sanitize.ts";
import type { LineInit, Token } from "./types.ts";

/** On the command's echo, with the count. */
export const TRIAL_LABEL = "trial · simulated · not saved";
/** On every other trial line. */
export const TRIAL_TAG = "trial · not saved";

/** How long a trial command may take, loading included, before the nudge answers instead. */
export const TRIAL_DEADLINE_MS = 25_000;

/** Whether a ghost's answer is the nudge to join: what a trial answers instead. */
export function isNudge(lines: readonly LineInit[]): boolean {
  return lines.some((l) => l.kind === "hint" && l.text === GHOST_NUDGE);
}

const joinText = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join("");
const trialLine = (l: LineInit): LineInit => ({ ...l, trial: true });
const hint = (tokens: readonly Token[]): LineInit => trialLine({ lane: "client", kind: "hint", text: joinText(tokens), tokens });

/** One sentence for what a trial never sends: speech nobody would hear, and what needs a player's own key. */
export function trialRefusal(cmd: Cmd): LineInit | null {
  if (cmd.verb === "say" || cmd.verb === "emote") {
    return hint([{ text: "Nobody hears a trial guest, so speech is not tried: " }, { text: "play", act: { run: "play" } }, { text: " to talk." }]);
  }
  if (["give", "drop", "tip", "leave"].includes(cmd.verb)) {
    return hint([{ text: `A trial can't ${cmd.verb}: that needs a player's own main key, so type ` }, { text: "play", act: { run: "play" } }, { text: " to join." }]);
  }
  return null;
}

/** The echo's receipt: what this was, and how much of the trial is used. */
export function trialReceipt(used: number, max: number): string {
  return `${TRIAL_LABEL} · ${String(used)} of ${String(max)}`;
}

/** Said once, before the first trial answer. */
export function trialBanner(): LineInit {
  return trialLine({
    lane: "client", kind: "system",
    text: "A trial: this room's own code answers a simulated guest. Nothing is signed, sent or saved, and nobody else sees it.",
  });
}

export function walkedLine(dirs: readonly string[]): LineInit {
  return trialLine({ lane: "client", kind: "system", text: `Your trial guest walked here first: ${dirs.map((d) => clean(d, 16)).join(", ")}.` });
}

/** The guest could not get to the visitor's room: the world's words (if any), then where it stands. */
export function blockedLines(worldText: string | null, where: string | null): LineInit[] {
  const out: LineInit[] = [];
  if (worldText !== null) {
    out.push(trialLine({ lane: "client", kind: "system", text: "Your trial guest was stopped on the way here:" }));
    for (const l of worldText.split("\n")) if (l.trim() !== "") out.push(trialLine({ lane: "world", kind: "refusal", text: clean(l, 280) }));
  } else {
    out.push(trialLine({ lane: "client", kind: "system", text: "Your trial guest can't find a way to this room." }));
  }
  out.push(trialLine({ lane: "client", kind: "system", text: `It stands in ${where ?? "another room"}, so this room's code did not run.` }));
  return out;
}

/** The chain refused the command itself: the world's refusal in its lane, a room's failure as quoted room text. */
export function refusedLines(e: WarrenTxError): LineInit[] {
  if (e.code === "world-refusal") return [trialLine({ lane: "world", kind: "refusal", text: clean(e.message, 400) })];
  const said = e.worldText ?? "";
  const out = [trialLine({ lane: "client", kind: "error", text: said === "" ? "This room's code failed, so nothing happened." : "This room's code failed, so nothing happened. It said:" })];
  if (said !== "") out.push(trialLine({ lane: "world", kind: "room", text: clean(said, 280) }));
  return out;
}

/** After the guest got something: none of it is kept. */
export function keptLine(gained: readonly string[], solved: boolean): LineInit | null {
  if (gained.length === 0 && !solved) return null;
  const what = gained.length > 0 ? `the ${gained.map((g) => clean(g, 32)).join(" and the ")}` : "this solve";
  return hint([{ text: `In a trial nothing is kept, ${what} included: ` }, { text: "play", act: { run: "play" } }, { text: " to keep it." }]);
}

export function limitLines(max: number): LineInit[] {
  return [{ lane: "client", kind: "system", text: `That was the trial: ${String(max)} commands, none of them saved.` }];
}

export function resetLine(): LineInit {
  return { lane: "client", kind: "system", text: "The world changed under your trial, so the next command starts it over." };
}
