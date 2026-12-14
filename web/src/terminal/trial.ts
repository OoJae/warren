// The ghost trial in the terminal (docs/design-web.md §1.3): which of a
// ghost's commands become a trial, and the label every trial line carries.
// This much is in the first paint. The rest loads on the first command that
// becomes a trial, never before: the words around an answer (./trialRun.ts)
// and the trial itself, with the play engine (src/play/trial.ts).

import { GHOST_NUDGE } from "../command/ghost.ts";
import type { Cmd } from "../command/grammar.ts";
import type { LineInit } from "./types.ts";

/** On a trial command's echo, with the count. */
export const TRIAL_LABEL = "trial · simulated · not saved";
/** On every other trial line. */
export const TRIAL_TAG = "trial · not saved";

/**
 * This page's trial, as the terminal needs to know it before the trial's own
 * code has loaded: where its guest stands while the trial is under way (a
 * room path; null before it starts and after a reset), whether it is used
 * up, and until when (ms since the epoch) a look or an examine stays the
 * ghost's own after the trial failed to answer, so that a slow or absent node
 * does not hold up what a ghost can answer itself. ./trialRun.ts keeps it
 * current. One trial per page, as pageTrial.
 */
export const trialState: { at: string | null; over: boolean; quietUntil: number } = { at: null, over: false, quietUntil: 0 };

/** Whether a ghost's answer is the nudge to join: what a trial answers instead. */
export function isNudge(lines: readonly LineInit[]): boolean {
  return lines.some((l) => l.kind === "hint" && l.text === GHOST_NUDGE);
}

/**
 * Whether a ghost's command goes to the trial (`today` is what the ghost
 * interpreter answered): anything the ghost would be nudged for, until the
 * trial is used up; and, while the trial's guest stands in this room, a look
 * or an examine, so that the room the trial shows (its things, its exits,
 * what its own code says of it) is the simulated one, not the saved one. For
 * a minute after the trial failed to answer, a look or an examine is not
 * sent to it.
 */
export function wantsTrial(cmd: Cmd, today: readonly LineInit[], roomPath: string, now = Date.now()): boolean {
  if (trialState.over) return false;
  if (isNudge(today)) return true;
  if (now < trialState.quietUntil) return false;
  return trialState.at === roomPath && (cmd.verb === "look" || cmd.verb === "examine");
}
