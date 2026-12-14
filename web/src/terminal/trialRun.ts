// One ghost-trial command in the terminal (docs/design-web.md §1.3): the
// controller hands over a command a ghost could not run, this file runs it
// as the page's trial (src/play/trial.ts) and prints the answer, every line
// of it labelled as simulated and not saved. Whenever the trial cannot give
// the room's own answer, the visitor gets what a ghost got before: the
// controller's `today` lines (the nudge to join, or a ghost's look).
//
// Loaded with import() on the first such command, so none of it is in the
// first paint.

import type { WarrenTxError } from "@warren/session-signer/core";
import { classifyOutput } from "../command/classify.ts";
import type { Cmd } from "../command/grammar.ts";
import { dropHeard } from "../command/heard.ts";
import { type CommandQueue, QueueFullError } from "../command/queue.ts";
import { network } from "../config/networks.ts";
import type { Trial, TrialAnswer } from "../play/trial.ts";
import { engine } from "../session/start.ts";
import { clean, cleanTitle } from "../text/sanitize.ts";
import type { Room } from "../world/types.ts";
import { TRIAL_LABEL, trialState } from "./trial.ts";
import type { Line, LineInit, Token } from "./types.ts";

/** How long a trial command may take, loading included, before the visitor gets today's answer instead. */
export const TRIAL_DEADLINE_MS = 20_000;
/** After the trial failed to answer, how long a look or an examine stays the ghost's own (trialState.quietUntil). */
export const TRIAL_QUIET_MS = 60_000;

/**
 * One trial command at a time on this page. The trial is the page's
 * (pageTrial), but a terminal's own queue goes with it when the terminal
 * unmounts (on the map or the Workshop and back), so a command from the new
 * terminal waits here for one still running from the old.
 */
let turn: Promise<unknown> = Promise.resolve();
/** Run `job` after the page's earlier trial commands; the next may start once it ends or `deadline` comes, whichever is first. */
function oneAtATime<T>(job: () => Promise<T>, deadline: Promise<unknown>): Promise<T> {
  const p = turn.then(job);
  turn = Promise.race([p, deadline]).catch(() => undefined);
  return p;
}

const joinText = (tokens: readonly Token[]): string => tokens.map((t) => t.text).join("");
const trialLine = (l: LineInit): LineInit => ({ ...l, trial: true });
const hint = (tokens: readonly Token[]): LineInit => trialLine({ lane: "client", kind: "hint", text: joinText(tokens), tokens });
const play: Token = { text: "play", act: { run: "play" } };

/** One sentence for what a trial never sends: speech nobody would hear, and what needs a player's own main key. */
export function trialRefusal(cmd: Cmd): LineInit | null {
  if (cmd.verb === "say" || cmd.verb === "emote") {
    return hint([{ text: "Nobody hears a trial guest, so a trial does not speak: type " }, play, { text: " to join and talk." }]);
  }
  if (["give", "drop", "tip", "leave"].includes(cmd.verb)) {
    return hint([{ text: `A trial can't ${cmd.verb}: that needs a player's own main key, so type ` }, play, { text: " to join." }]);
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
    text: "A trial: this room's own code answers a simulated guest. Nothing is signed, broadcast or saved, and no other player sees it. The scene and the side panel still show the saved world.",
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

/** After the guest got something: none of it is kept, and a player who joins starts with nothing. */
export function keptLine(gained: readonly string[], solved: boolean): LineInit | null {
  if (gained.length === 0 && !solved) return null;
  const what = gained.length > 0 ? `the ${gained.map((g) => clean(g, 32)).join(" and the ")}` : "this solve";
  const then = gained.length > 1 ? " to earn them for real." : gained.length > 0 ? " to earn it for real." : " to solve this room for real.";
  return hint([{ text: `In a trial nothing is kept, ${what} included: type ` }, play, { text: then }]);
}

/** The trial is used up: said once, before today's answer (the nudge to join). */
export function limitLine(used: number): LineInit {
  return { lane: "client", kind: "system", text: `That was the trial: ${String(used)} commands, none of them saved.` };
}

export function resetLine(): LineInit {
  return { lane: "client", kind: "system", text: "The world changed under your trial, so the next command starts it over." };
}

export interface TrialRunDeps {
  readonly line: string;
  readonly cmd: Cmd;
  /** the command's echo, which carries the trial's label and count */
  readonly echoId: number;
  /** What a ghost got for this command before there was a trial: the nudge, or a ghost's look. */
  readonly today: readonly LineInit[];
  /** the room the visitor typed it in */
  readonly here: Room;
  readonly spawnPath: string;
  /** the room the visitor is looking at now: they may walk on while the trial answers */
  current(): Room | null;
  append(lines: readonly LineInit[]): void;
  update(id: number, patch: Partial<Line>): void;
  /** typewriter marks, as the controller sets them */
  fresh(lines: readonly LineInit[]): LineInit[];
  readonly fx: { refuse(): void; celebrate(): void };
  /** the controller's queue: one command in flight */
  readonly queue: CommandQueue;
  /** log lines already shown, which a reply repeats */
  readonly heard: Set<string>;
  /** RoomJSON by slug or path (cached) */
  room(ref: string): Promise<Room | null>;
  /** walk the ghost into a room the guest went to, without a second look */
  follow(room: Room): void;
}

/** Run one ghost command as the page's trial and print the answer. Never throws. */
export async function runTrial(d: TrialRunDeps): Promise<void> {
  const refused = trialRefusal(d.cmd);
  if (refused) {
    d.append([refused]);
    return;
  }
  d.update(d.echoId, { pending: true });
  const giveUp = (lines: readonly LineInit[] = d.today): void => {
    d.update(d.echoId, { pending: false, receipt: "" });
    d.append(d.fresh(lines));
  };
  const failed = (): void => {
    trialState.quietUntil = Date.now() + TRIAL_QUIET_MS;
    giveUp();
  };
  let answer: TrialAnswer;
  let trial: Trial;
  try {
    [answer, trial] = await d.queue.push(async () => {
      // the deadline starts when this command's turn comes; past it, the trial drops whatever arrives late
      let waiting = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => { waiting = false; resolve(null); }, TRIAL_DEADLINE_MS); });
      const job = oneAtATime(async (): Promise<[TrialAnswer, Trial]> => {
        if (!waiting) throw new Error("the trial took too long");
        const e = await engine();
        const t = await e.pageTrial(network, { spawnPath: d.spawnPath, room: (p) => d.room(p) });
        return [await t.run(d.line, d.here.path, () => waiting), t];
      }, late);
      job.catch(() => undefined);
      try {
        const got = await Promise.race([job, late]);
        if (got === null) throw new Error("the trial took too long");
        return got;
      } finally {
        clearTimeout(timer);
      }
    });
  } catch (e) {
    // the chunk, the account, the node, the queue or the deadline: the trial stays out of the way
    if (e instanceof QueueFullError) giveUp();
    else failed();
    return;
  }
  try {
    trialState.at = trial.used > 0 ? trial.roomPath : null;
    await show(d, answer, giveUp, failed);
  } catch {
    // printing failed part way (a room read, say): the echo must not stay pending
    d.update(d.echoId, { pending: false });
  }
}

async function show(d: TrialRunDeps, answer: TrialAnswer, giveUp: (lines?: readonly LineInit[]) => void, failed: () => void): Promise<void> {
  const { here } = d;
  if (!answer.ok) {
    if (answer.why === "limit") {
      trialState.over = true;
      trialState.at = null;
      giveUp([limitLine(answer.used), ...d.today]);
    } else if (answer.why === "reset") {
      giveUp([resetLine(), ...d.today]);
    } else if (answer.why === "down") {
      failed();
    } else {
      d.update(d.echoId, { pending: false, trial: true, receipt: trialReceipt(answer.used, answer.max) });
      const lines: LineInit[] = answer.first ? [trialBanner()] : [];
      if (answer.why === "blocked") {
        const stands = answer.roomPath === null ? null : await d.room(answer.roomPath).catch(() => null);
        lines.push(...blockedLines(answer.worldText, stands ? cleanTitle(stands.title) : null));
      } else if (answer.error) {
        lines.push(...refusedLines(answer.error));
      }
      d.append(d.fresh(lines));
      d.fx.refuse();
    }
    return;
  }
  d.update(d.echoId, { pending: false, trial: true, receipt: trialReceipt(answer.used, answer.max) });
  const next = answer.nowPath !== answer.roomPath ? await d.room(answer.nowPath).catch(() => null) : null;
  const lines: LineInit[] = answer.first ? [trialBanner()] : [];
  if (answer.walked.length > 0) lines.push(walkedLine(answer.walked));
  // the reply is the simulation's; the rooms only style it (a token only where the text is exactly theirs)
  const out = dropHeard(answer.lines, d.heard);
  lines.push(...classifyOutput(out, { room: here, next, self: answer.name }).map(trialLine));
  const kept = keptLine(answer.gained, answer.solved);
  if (kept) lines.push(kept);
  d.append(d.fresh(lines));
  if (answer.solved) d.fx.celebrate();
  // the guest moved on (a room's own verb took it): the ghost follows, if it is still where it typed the command
  if (next && next.slug !== here.slug && (next.listed || next.path === d.spawnPath) && d.current()?.slug === here.slug) d.follow(next);
}
