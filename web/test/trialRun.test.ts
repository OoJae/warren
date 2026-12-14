// One ghost-trial command in the terminal (src/terminal/trialRun.ts), with
// the play engine replaced: what the echo and the lines say for each kind of
// answer, and that every failure gives the visitor today's answer, labelled
// as nothing, with the echo no longer waiting.

import { WarrenTxError } from "@warren/session-signer/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nudge } from "../src/command/ghost.ts";
import { parse } from "../src/command/grammar.ts";
import { createQueue } from "../src/command/queue.ts";
import type { Trial, TrialAnswer } from "../src/play/trial.ts";
import { TRIAL_LABEL, trialState } from "../src/terminal/trial.ts";
import { TRIAL_DEADLINE_MS, TRIAL_QUIET_MS, type TrialRunDeps, runTrial } from "../src/terminal/trialRun.ts";
import type { Line, LineInit } from "../src/terminal/types.ts";
import { room } from "./helpers.ts";

const engine = vi.hoisted(() => ({ pageTrial: vi.fn<() => Promise<unknown>>() }));
vi.mock("../src/session/start.ts", () => ({ engine: () => Promise.resolve(engine) }));

const commons = room("commons");
const OK: TrialAnswer = {
  ok: true, lines: ["The Warden looks up from a ledger thick with names."], walked: [], roomPath: commons.path, nowPath: commons.path,
  gained: [], solved: false, first: true, name: "guest-abc123", used: 1, max: 20,
};
const no = (why: Extract<TrialAnswer, { ok: false }>["why"], more: Partial<Extract<TrialAnswer, { ok: false }>> = {}): TrialAnswer => ({
  ok: false, why, worldText: null, roomPath: null, error: null, first: false, used: 3, max: 20, ...more,
});

function fakeTrial(answer: TrialAnswer | Promise<TrialAnswer>, used = 1): Trial {
  return { run: () => Promise.resolve(answer), reset: () => undefined, name: "guest-abc123", used, roomPath: commons.path };
}

function harness(line = "talk to warden", today: readonly LineInit[] = [nudge()]) {
  const lines: LineInit[] = [];
  const patches: Partial<Line>[] = [];
  const d: TrialRunDeps = {
    line, cmd: parse(line), echoId: 7, today, here: commons, spawnPath: commons.path,
    current: () => commons,
    append: (ls) => { lines.push(...ls); },
    update: (_id, p) => { patches.push(p); },
    fresh: (ls) => [...ls],
    fx: { refuse: vi.fn(), celebrate: vi.fn() },
    queue: createQueue(),
    heard: new Set(),
    room: () => Promise.resolve(commons),
    follow: vi.fn(),
  };
  const echo = (): Partial<Line> => Object.assign({}, ...patches) as Partial<Line>;
  return { d, lines, echo };
}

beforeEach(() => {
  trialState.at = null;
  trialState.over = false;
  trialState.quietUntil = 0;
  engine.pageTrial.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe("a trial command in the terminal", () => {
  it("labels the echo with the count and every line it prints", async () => {
    engine.pageTrial.mockResolvedValue(fakeTrial(OK));
    const h = harness();
    await runTrial(h.d);
    expect(h.echo()).toMatchObject({ pending: false, trial: true, receipt: `${TRIAL_LABEL} · 1 of 20` });
    expect(h.lines.length).toBeGreaterThanOrEqual(2);
    for (const l of h.lines) expect(l.trial, l.text).toBe(true);
    expect(h.lines.map((l) => l.text)).toContain("The Warden looks up from a ledger thick with names.");
    // the banner says what is and is not sent, and that the picture is the saved world
    expect(h.lines[0]?.text).toBe(
      "A trial: this room's own code answers a simulated guest. Nothing is signed, broadcast or saved, and no other player sees it. "
      + "The scene and the side panel still show the saved world.",
    );
    // the guest stands here now: a look here goes to the trial
    expect(trialState.at).toBe(commons.path);
  });

  it("refuses what needs the main key without loading anything", async () => {
    const h = harness("give feather to ada");
    await runTrial(h.d);
    expect(engine.pageTrial).not.toHaveBeenCalled();
    expect(h.lines).toHaveLength(1);
    expect(h.lines[0]?.text).toBe("A trial can't give: that needs a player's own main key, so type play to join.");
  });

  it("gives today's answer, unlabelled, when the trial cannot open or the node fails", async () => {
    const failures: unknown[] = [
      new Error("the trial account is short of funds"),
      new WarrenTxError({ code: "network", message: "Can't reach the network.", detail: "HTTP 429" }),
    ];
    for (const f of failures) {
      engine.pageTrial.mockRejectedValueOnce(f);
      const h = harness();
      await runTrial(h.d);
      expect(h.lines).toEqual([nudge()]);
      expect(h.echo()).toMatchObject({ pending: false, receipt: "" });
      expect(h.echo().trial).toBeUndefined();
    }
    engine.pageTrial.mockResolvedValue(fakeTrial(no("down")));
    const h = harness();
    await runTrial(h.d);
    expect(h.lines).toEqual([nudge()]);
  });

  it("after a failure, leaves a look or an examine to the ghost for a minute", async () => {
    engine.pageTrial.mockResolvedValue(fakeTrial(no("down")));
    const before = Date.now();
    await runTrial(harness().d);
    expect(trialState.quietUntil).toBeGreaterThanOrEqual(before + TRIAL_QUIET_MS);
    // an answer, even a refusal, is not a failure
    trialState.quietUntil = 0;
    engine.pageTrial.mockResolvedValue(fakeTrial(no("blocked", { roomPath: commons.path })));
    await runTrial(harness("look at telescope").d);
    expect(trialState.quietUntil).toBe(0);
  });

  it("runs one trial command at a time on the page, even from two terminals", async () => {
    // a terminal that unmounted and the one that replaced it: each has its own queue
    let inFlight = 0;
    let most = 0;
    const gates: (() => void)[] = [];
    const t: Trial = {
      run: async () => {
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise<void>((resolve) => { gates.push(resolve); });
        inFlight--;
        return OK;
      },
      reset: () => undefined, name: "guest-abc123", used: 1, roomPath: commons.path,
    };
    engine.pageTrial.mockResolvedValue(t);
    const a = harness();
    const b = harness("choose 2");
    const both = Promise.all([runTrial(a.d), runTrial(b.d)]);
    await vi.waitFor(() => { expect(gates).toHaveLength(1); });
    gates[0]?.();
    await vi.waitFor(() => { expect(gates).toHaveLength(2); });
    gates[1]?.();
    await both;
    expect(most).toBe(1);
    expect(a.lines.map((l) => l.text)).toContain(OK.lines[0]);
    expect(b.lines.map((l) => l.text)).toContain(OK.lines[0]);
  });

  it("gives today's answer when the trial takes too long", async () => {
    vi.useFakeTimers();
    engine.pageTrial.mockResolvedValue(fakeTrial(new Promise<TrialAnswer>(() => undefined)));
    const h = harness();
    const done = runTrial(h.d);
    await vi.advanceTimersByTimeAsync(TRIAL_DEADLINE_MS + 1);
    await done;
    expect(h.lines).toEqual([nudge()]);
    expect(h.echo()).toMatchObject({ pending: false });
  });

  it("at the cap, says so once, then the nudge, and stops trying", async () => {
    engine.pageTrial.mockResolvedValue(fakeTrial(no("limit", { used: 20 }), 20));
    const h = harness();
    await runTrial(h.d);
    expect(h.lines.map((l) => l.text)).toEqual(["That was the trial: 20 commands, none of them saved.", nudge().text]);
    expect(trialState).toMatchObject({ at: null, over: true });
  });

  it("reports a gated door in the room's words and where the guest stands", async () => {
    const note = 'A note on the bottom rung stops you: "Bring a lens of your own, or do not climb."';
    engine.pageTrial.mockResolvedValue(fakeTrial(no("blocked", { worldText: note, roomPath: commons.path, first: true, used: 2 })));
    const h = harness("look at telescope");
    await runTrial(h.d);
    const texts = h.lines.map((l) => l.text);
    expect(texts).toContain(note);
    expect(texts.at(-1)).toBe("It stands in The Commons, so this room's code did not run.");
    expect(h.lines.find((l) => l.text === note)).toMatchObject({ lane: "world", kind: "refusal", trial: true });
    expect(h.echo()).toMatchObject({ trial: true, receipt: `${TRIAL_LABEL} · 2 of 20` });
  });

  it("when the world moved under the trial, says so and gives today's answer", async () => {
    engine.pageTrial.mockResolvedValue(fakeTrial(no("reset"), 0));
    const h = harness("look", [{ lane: "world", kind: "title", text: "The Commons" }]);
    await runTrial(h.d);
    expect(h.lines.map((l) => l.text)).toEqual(["The world changed under your trial, so the next command starts it over.", "The Commons"]);
    expect(trialState.at).toBeNull();
  });
});
