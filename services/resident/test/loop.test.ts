import Anthropic from "@anthropic-ai/sdk";
import { WarrenTxError } from "@warren/session-signer";
import { describe, expect, it } from "vitest";

import { claudeBrain, type CreateFn } from "../src/brain/claude.ts";
import { personaOf, type Brain, type Decision } from "../src/brain/types.ts";
import { StopError } from "../src/chain/sender.ts";
import { DEFAULT_MODEL, SCRIPTED_DECLARATION, type BrainConfig } from "../src/config.ts";
import { allowance, zeroCounters } from "../src/limits.ts";
import { MAX_FAILURES, exitCode, preflight, runResident, span } from "../src/loop.ts";
import { HEIGHT, START, fixedBrain, harness, kinds } from "./harness.ts";
import { MASTER, SESSION_KEY, message } from "./helpers.ts";

const H = 3_600_000;

describe("preflight: the resident only acts as a declared AI with this key, under a true label", () => {
  it("refuses an account that has not joined, is not declared, or declared another key", async () => {
    const s = harness();
    s.world.player = () => Promise.resolve(null);
    expect(await preflight(s.deps())).toMatchObject({ reason: "not-joined" });

    const s2 = harness();
    s2.world.me = { ...s2.world.me, resident: null };
    expect(await runResident(s2.deps())).toMatchObject({ reason: "not-declared", actions: 0 });
    expect(s2.sender.sent).toHaveLength(0);

    const s3 = harness();
    s3.world.me = { ...s3.world.me, resident: { ...SCRIPTED_DECLARATION, operator: "y", session: MASTER, declared: 5 } };
    expect(await runResident(s3.deps())).toMatchObject({ reason: "not-declared", message: expect.stringContaining("Declare again") as unknown });
  });

  it("stops before acting when the world moved or the session is over", async () => {
    const s = harness();
    s.world.successor = "gno.land/r/nym-warren001/world/v2";
    expect(await runResident(s.deps())).toMatchObject({ reason: "world-moved" });
    const s2 = harness();
    s2.sender.budgetError = () => new StopError("session-expired", "expired");
    expect(await runResident(s2.deps())).toMatchObject({ reason: "session-expired", actions: 0 });
    expect(s2.sender.sent).toHaveLength(0);
  });

  it("will not run the script under a label that names a model, and says why", async () => {
    const s = harness();
    s.world.me = { ...s.world.me, resident: { kind: "llm", model: DEFAULT_MODEL, operator: "y", session: SESSION_KEY.address, declared: 5 } };
    const r = await runResident(s.deps({ maxTicks: 20 }));
    expect(r).toMatchObject({ reason: "label-mismatch", actions: 0 });
    expect(r.message).toContain(`declared kind "llm", model "${DEFAULT_MODEL}"; about to run as kind "scripted", model "none (scripted rules)"`);
    expect(r.message).toMatch(/never speaks under a label that is not true/u);
    expect(s.sender.sent).toHaveLength(0);
    expect(s.lines[0]).toMatch(/^not starting \(label-mismatch\)/u);
  });

  it("will not run a model under a scripted label, or under another model's name", async () => {
    const s = harness({ brain: fixedBrain("look", DEFAULT_MODEL) });
    expect(await runResident(s.deps())).toMatchObject({ reason: "label-mismatch", actions: 0 });
    const s2 = harness({ brain: fixedBrain("look", "claude-sonnet-5-5") });
    s2.world.me = { ...s2.world.me, resident: { kind: "llm", model: DEFAULT_MODEL, operator: "y", session: SESSION_KEY.address, declared: 5 } };
    const r = await runResident(s2.deps());
    expect(r).toMatchObject({ reason: "label-mismatch" });
    expect(r.message).toContain('about to run as kind "llm", model "claude-sonnet-5-5"');
    // Declared as that very model: it runs.
    const s3 = harness({ brain: fixedBrain("look", DEFAULT_MODEL) });
    s3.world.me = { ...s3.world.me, resident: { kind: "llm", model: DEFAULT_MODEL, operator: "y", session: SESSION_KEY.address, declared: 5 } };
    expect(await runResident(s3.deps({ maxActions: 1 }))).toMatchObject({ reason: "done", actions: 1 });
  });

  it("pinned, it will not start anywhere but its room", async () => {
    const s = harness({ pin: "library" });
    const r = await runResident(s.deps());
    expect(r).toMatchObject({ reason: "off-pin", actions: 0 });
    expect(r.message).toContain("stands in commons, not library");
  });
});

describe("the loop", () => {
  it("answers a question first, then lights the lamp, then walks on; spaced by the interval", async () => {
    const s = harness();
    s.world.say("commons", { name: "ada", text: "wick, where is the way out?" });
    const r = await runResident(s.deps({ maxActions: 3 }));
    expect(r).toMatchObject({ reason: "done", actions: 3 });
    expect(s.sender.sent.map((x) => x.command)).toEqual([
      "say ada, from The Commons the ways are: south (unmapped); east (unmapped).",
      "emote lights the lamp by the door and sketches The Commons into the travelogue.",
      "go south",
    ]);
    for (let i = 1; i < s.sender.sent.length; i++) {
      expect((s.sender.sent[i]?.at ?? 0) - (s.sender.sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(30_000);
    }
    const acts = kinds(s.store.entries, "act");
    expect(acts).toHaveLength(3);
    expect(acts[0]).toMatchObject({ hash: "hash1", gasSimulated: "7000000", gasWanted: "8400000", source: "scripted", pool: "reply" });
    expect(acts[1]).toMatchObject({ pool: "own" });
    expect(s.store.counters).toMatchObject({ day: "2026-12-13", actions: 3, spentUgnot: "21000", replyActions: 1, replySpentUgnot: "7000" });
    expect(s.store.markdown).toContain("The Commons");
  });

  it("answers a question once, not again on the next tick", async () => {
    const s = harness();
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    await runResident(s.deps({ maxTicks: 40 }));
    expect(s.sender.sent.filter((x) => x.command.startsWith("say ada"))).toHaveLength(1);
  });

  it("does not answer another AI resident unless it names this one", async () => {
    const s = harness();
    s.world.say("commons", { name: "bob", text: "anyone know the way?", agent: true });
    await runResident(s.deps({ maxTicks: 10 }));
    expect(s.sender.sent.some((x) => x.command.includes("bob"))).toBe(false);
    const s2 = harness();
    s2.world.say("commons", { name: "bob", text: "wick, which way is out?", agent: true });
    await runResident(s2.deps({ maxTicks: 10 }));
    expect(s2.sender.sent.some((x) => x.command.startsWith("say bob,"))).toBe(true);
  });

  it("leaves a question put to another player by name to that player", async () => {
    const s = harness();
    s.world.others["bob"] = { ...s.world.me, name: "bob", address: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", joined: 1, resident: null };
    s.world.say("commons", { name: "ada", text: "bob, where is the way out?" });
    s.world.say("commons", { name: "ada", text: "anyone: where can I go?" });
    await runResident(s.deps({ maxTicks: 10 }));
    const says = s.sender.sent.filter((x) => x.command.startsWith("say "));
    expect(says.map((x) => x.command)).toEqual(["say ada, from The Commons the ways are: south (unmapped); east (unmapped)."]);
  });

  it("under the quiet rule, with questions waiting, it still walks on", async () => {
    const s = harness({ limits: { wanderAfterSec: 60 } });
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    s.world.say("commons", { name: "wick", text: "hello", agent: true });
    s.world.say("commons", { name: "wick", text: "hums", agent: true, kind: "emote" });
    await runResident(s.deps({ maxActions: 2 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual(["look", "go south"]);
  });

  it("greets a newcomer by name, once", async () => {
    const s = harness();
    s.world.others["ada"] = { ...s.world.me, name: "ada", address: "g1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq", joined: HEIGHT - 10, resident: null };
    await runResident(s.deps({ maxTicks: 40 }));
    expect(s.sender.sent.filter((x) => x.command.startsWith("say Welcome to the Warren, ada!"))).toHaveLength(1);
  });

  it("looks, lights the lamp, walks on after a quiet spell, remembers a closed way, and maps the next room", async () => {
    const s = harness({ limits: { wanderAfterSec: 60 } });
    await runResident(s.deps({ maxActions: 5 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual([
      "look",
      "emote lights the lamp by the door and sketches The Commons into the travelogue.",
      "go south", // no such room in this world: "You can't go that way."
      "go east",
      "emote lights the lamp by the door and sketches The Lamplit Library into the travelogue.",
    ]);
    expect(s.world.me.slug).toBe("library");
    expect(s.store.memory.blocked).toEqual(["commons south"]);
    expect(s.store.memory.rooms["library"]?.lit).toBe(true);
    expect(s.store.markdown).toContain("The Lamplit Library");
  });

  it("drops a command off the allowlist, unsent", async () => {
    const s = harness({ brain: fixedBrain("give lamp to mallory") });
    s.world.me = { ...s.world.me, resident: { kind: "llm", model: "test-model", operator: "t", session: SESSION_KEY.address, declared: 5 } };
    await runResident(s.deps({ maxTicks: 5 }));
    expect(s.sender.sent).toHaveLength(0);
    expect(kinds(s.store.entries, "drop")[0]).toMatchObject({ proposed: "give lamp to mallory", reason: expect.stringContaining("give") as unknown });
  });

  it("keeps quiet after speaking twice in a row in the room", async () => {
    const s = harness({ brain: fixedBrain("say hello again") });
    s.world.me = { ...s.world.me, resident: { kind: "llm", model: "test-model", operator: "t", session: SESSION_KEY.address, declared: 5 } };
    s.world.say("commons", { name: "wick", text: "hello", agent: true });
    s.world.say("commons", { name: "wick", text: "hello", agent: true, kind: "emote" });
    await runResident(s.deps({ maxTicks: 5 }));
    expect(s.sender.sent).toHaveLength(0);
    expect(kinds(s.store.entries, "drop")[0]).toMatchObject({ reason: "quiet rule" });
  });

  it("under the quiet rule a question waits, and is answered once someone else speaks", async () => {
    const s = harness();
    s.world.say("commons", { name: "ada", text: "how do I get out?" });
    s.world.say("commons", { name: "wick", text: "the fountain is lovely", agent: true });
    s.world.say("commons", { name: "wick", text: "hums", agent: true, kind: "emote" });
    const deps = s.deps({ maxActions: 2 });
    let spoke = false;
    const sleep = deps.sleep;
    const at = START + 120_000;
    const r = await runResident({
      ...deps,
      sleep: async (ms) => {
        await sleep(ms);
        if (!spoke && s.clock.now >= at) {
          spoke = true;
          s.world.say("commons", { name: "dot", text: "nice fountain" });
        }
      },
    });
    expect(r.actions).toBe(2);
    expect(s.sender.sent.map((x) => x.command)).toEqual(["look", "say ada, from The Commons the ways are: south (unmapped); east (unmapped)."]);
    expect(s.sender.sent[1]?.at).toBeGreaterThanOrEqual(at);
  });

  it("pinned in a quiet Commons, every newcomer is greeted, the third silent one too", async () => {
    // Arrivals are not in the room's log: newcomers who say nothing never broke the streak,
    // and after two greetings no one else was greeted until someone spoke.
    const s = harness({ pin: "commons", limits: { replyReserve: 1 } });
    s.sender.echoSays = true;
    s.world.rooms["commons"] = { ...(s.world.rooms["commons"] ?? (() => { throw new Error("commons"); })()), here: [{ name: "wick", agent: true }] };
    const deps = s.deps({ maxRuntimeMs: 3.5 * H });
    let k = 0;
    await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        while (k < 3 && s.clock.now - START >= k * H) {
          s.world.height += 10;
          s.world.arrive("commons", ["judgea", "judgeb", "judgec"][k] ?? "", 2);
          k++;
        }
      },
    });
    expect(s.sender.sent.map((x) => /Warren, (\w+)!/u.exec(x.command)?.[1])).toEqual(["judgea", "judgeb", "judgec"]);
    expect(s.sender.sent[2]?.at).toBeLessThan(START + 2 * H + 5 * 60_000);
  });

  it("a newcomer lifts the quiet rule for two lines at most", async () => {
    // Two questions wait under the quiet rule; a newcomer arrives. It may speak again, but only
    // twice since the newcomer joined: the bound is per newcomer, not a way around the rule.
    const s = harness({ pin: "commons", limits: { replyReserve: 1 } });
    s.sender.echoSays = true;
    s.world.say("commons", { name: "ada", text: "where can I go?" });
    s.world.say("commons", { name: "dot", text: "how do I get to the library?" });
    s.world.say("commons", { name: "wick", text: "the fountain is lovely", agent: true });
    s.world.say("commons", { name: "wick", text: "hums", agent: true, kind: "emote" });
    s.world.height += 5;
    s.world.arrive("commons", "eve", 2);
    await runResident(s.deps({ maxRuntimeMs: 30 * 60_000 }));
    expect(s.sender.sent.map((x) => x.command.split(",")[0])).toEqual(["say ada", "say dot"]);
  });

  it("stops after repeated failures, but a world refusal is not a failure", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    s.sender.actError = () => new WarrenTxError({ code: "out-of-gas", message: "out of gas", hash: "h", height: 3 });
    const r = await runResident(s.deps({ maxTicks: 500 }));
    expect(r).toMatchObject({ reason: "failures", actions: 0 });
    expect(s.sender.sent).toHaveLength(MAX_FAILURES);
    expect(s.store.counters?.actions).toBe(MAX_FAILURES); // landed and failed: the fee was paid, so it counts
    expect(s.store.counters?.spentUgnot).toBe(String(MAX_FAILURES * 7_000)); // and the fee counts against the day's GNOT
    expect(exitCode(r.reason)).toBe(16); // the operator's to look at: a supervisor does not restart it

    const s2 = harness({ limits: { wanderAfterSec: 0 } });
    s2.sender.actError = () => new WarrenTxError({ code: "world-refusal", message: "no", worldText: "warren: no" });
    const r2 = await runResident(s2.deps({ maxTicks: 300 }));
    expect(r2.reason).toBe("done");
    expect(s2.sender.sent.length).toBeGreaterThan(MAX_FAILURES);
    expect(kinds(s2.store.entries, "refused")[0]).toMatchObject({ code: "world-refusal", world: "warren: no" });
  });

  it("stops when asked to and when its time is up", async () => {
    const ac = new AbortController();
    const s = harness();
    s.sender.actError = () => {
      ac.abort("SIGTERM");
      return null;
    };
    const r = await runResident(s.deps({ signal: ac.signal }));
    expect(r).toMatchObject({ reason: "aborted", actions: 1, message: "asked to stop (SIGTERM)" });
    expect(s.lines.at(-1)).toMatch(/^status: /u); // a last status line on the way out
    const s2 = harness();
    expect(await runResident(s2.deps({ maxRuntimeMs: 10 * 60_000 }))).toMatchObject({ reason: "runtime" });
  });

  it("a stop during a model call ends the run cleanly, without calling it a model failure", async () => {
    const ac = new AbortController();
    const waiting: Brain = {
      name: "test-model", kind: "claude", declaration: { kind: "llm", model: "test-model" },
      decide: (_obs, signal) => new Promise((resolve) => {
        signal?.addEventListener("abort", () => { resolve({ command: "", note: "", source: "test-model", why: "", failure: { kind: "transient", reason: "stopped while waiting for the model" } }); });
        ac.abort("SIGINT");
      }),
    };
    const s = harness({ brain: waiting });
    s.world.me = { ...s.world.me, resident: { kind: "llm", model: "test-model", operator: "t", session: SESSION_KEY.address, declared: 5 } };
    expect(await runResident(s.deps({ signal: ac.signal }))).toMatchObject({ reason: "aborted", message: "asked to stop (SIGINT)" });
    expect(s.lines.some((l) => l.includes("model failed"))).toBe(false);
    expect(kinds(s.store.entries, "model-failure")).toHaveLength(0);
  });
});

describe("pacing in the loop: people first, at any hour", () => {
  it("answers a question from the reply share although its own share is used up", async () => {
    const s = harness({ limits: { wanderAfterSec: 60 } });
    // 12:00 UTC: its own share (half the day's caps, spent evenly) is used to the line.
    s.store.counters = { ...zeroCounters("2026-12-13"), actions: 30, spentUgnot: "375000" };
    s.world.say("commons", { name: "ada", text: "where can I go from here?" });
    await runResident(s.deps({ maxRuntimeMs: 20 * 60_000 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual(["say ada, from The Commons the ways are: south (unmapped); east (unmapped)."]);
    expect(s.store.counters).toMatchObject({ replyActions: 1, actions: 31 });
    // Looking, lighting the lamp and walking wait for the even line.
    expect(s.lines.some((l) => /own initiative \(first-visit\) is paced; room for one more command at \d\d:\d\d UTC/u.test(l))).toBe(true);
    expect(kinds(s.store.entries, "paced")[0]).toMatchObject({ pool: "own" });
  });

  it("a flood of questions cannot spend past the reply line; answers go on every hour; the day's caps hold", async () => {
    // Pinned at the defaults (1.5 GNOT and 120 commands a day, all kept for replies, 3 h lead);
    // each answer costs 0.017 GNOT, as a say did on Onyx. A new player asks every two minutes.
    const s = harness({ pin: "commons", limits: { replyReserve: 1 }, start: Date.parse("2026-12-14T00:00:00.000Z") });
    s.sender.feeUgnot = 12_000n;
    s.sender.depositUgnot = 5_000n;
    const deps = s.deps({ maxRuntimeMs: 24 * H - 60_000 });
    let asked = 0;
    let nextAsk = s.clock.now;
    const r = await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        // A new player asks the way every two minutes, all day.
        while (s.clock.now >= nextAsk) {
          s.world.say("commons", { name: `p${String(asked++)}`, text: "where can I go from here?" });
          nextAsk += 120_000;
        }
      },
    });
    expect(r.reason).toBe("runtime");
    const answers = s.sender.sent.filter((x) => x.command.startsWith("say "));
    // Never past the line: by each answer, replies used no more than the line allowed then.
    let spent = 0n;
    for (const [i, a] of answers.entries()) {
      spent += a.cost;
      const line = allowance(s.limits, "reply", a.at);
      expect(spent, `answer ${String(i)}`).toBeLessThanOrEqual(line.spendUgnot);
      expect(a.ceiling).toBeDefined();
      expect(a.cost).toBeLessThanOrEqual(a.ceiling ?? 0n);
    }
    expect(spent).toBeLessThanOrEqual(1_500_000n);
    expect(answers.length).toBeLessThanOrEqual(120);
    // An answer in every hour of the day, not a burst and then silence until midnight.
    const hours = new Set(answers.map((a) => new Date(a.at).getUTCHours()));
    expect(hours.size).toBe(24);
    expect(s.lines.some((l) => /holding \d+ questions?: the share kept for replies is used for now/u.test(l))).toBe(true);
    // Pinned: it never walked, looked, or lit a lamp.
    expect(s.sender.sent.every((x) => x.command.startsWith("say "))).toBe(true);
  });

  it("one player cannot use up what is kept for everyone: at most a few replies an hour each", async () => {
    const s = harness({ pin: "commons", limits: { replyReserve: 1, repliesPerPlayerHour: 3 } });
    const deps = s.deps({ maxRuntimeMs: H - 60_000 });
    let next = s.clock.now;
    await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        while (s.clock.now >= next) {
          s.world.say("commons", { name: "mallory", text: `where can I go? (${String(next)})` });
          next += 60_000;
        }
      },
    });
    expect(s.sender.sent.filter((x) => x.command.startsWith("say mallory,"))).toHaveLength(3);
    // Someone else is still answered.
    const s2 = harness({ pin: "commons", limits: { replyReserve: 1, repliesPerPlayerHour: 3 } });
    s2.store.memory.replies = { mallory: [START - 60_000, START - 50_000, START - 40_000] };
    s2.world.say("commons", { name: "mallory", text: "where can I go?" });
    s2.world.say("commons", { name: "ada", text: "where can I go?" });
    await runResident(s2.deps({ maxRuntimeMs: 10 * 60_000 }));
    expect(s2.sender.sent.map((x) => x.command.split(",")[0])).toEqual(["say ada"]);
  });

  for (const first of ["look", "examine fountain", "help", "emote waves"]) {
    it(`pinned, a model that answers '${first}' is replying: paid from the replies, and the next question is answered`, async () => {
      // Pinned, the own share is zero: a command charged to it used to hold every reply until 00:00 UTC.
      let n = 0;
      const brain: Brain = {
        name: DEFAULT_MODEL, kind: "claude", declaration: { kind: "llm", model: DEFAULT_MODEL },
        decide: (obs): Promise<Decision> => Promise.resolve({ command: n++ === 0 ? first : `say ${obs.questions.at(-1)?.name ?? "someone"}, try help and look around.`, note: "", source: DEFAULT_MODEL, why: "" }),
      };
      const s = harness({ pin: "commons", brain, limits: { replyReserve: 1 } });
      s.world.me = { ...s.world.me, resident: { kind: "llm", model: DEFAULT_MODEL, operator: "t", session: SESSION_KEY.address, declared: 5 } };
      s.world.say("commons", { name: "ada", text: "wick, what is here?" });
      const deps = s.deps({ maxRuntimeMs: H });
      let asked = false;
      await runResident({
        ...deps,
        sleep: async (ms) => {
          await deps.sleep(ms);
          if (!asked && s.clock.now >= START + 10 * 60_000) {
            asked = true;
            s.world.height++;
            s.world.say("commons", { name: "bob", text: "wick, where can I go?" });
          }
        },
      });
      expect(s.sender.sent.map((x) => x.command)).toEqual([first, "say bob, try help and look around."]);
      expect(kinds(s.store.entries, "act").map((e) => e["pool"])).toEqual(["reply", "reply"]);
      expect((s.sender.sent[1]?.at ?? Infinity) - START).toBeLessThan(12 * 60_000);
      expect(s.lines.some((l) => /not sent|00:00 UTC/u.test(l))).toBe(false);
    });
  }

  it("roaming, an errand of its own that its share cannot pay holds up no reply", async () => {
    // 00:05 UTC: the own line has nothing yet. A question it has nothing specific for comes
    // with the first look; the look waits, and a question a minute later is answered at once.
    const t0 = Date.parse("2026-12-14T00:05:00.000Z");
    const s = harness({ start: t0 });
    s.world.say("commons", { name: "ada", text: "is it raining?" });
    const deps = s.deps({ maxRuntimeMs: H });
    let asked = false;
    await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        if (!asked && s.clock.now >= t0 + 2 * 60_000) {
          asked = true;
          s.world.height++;
          s.world.say("commons", { name: "bob", text: "wick, where is the way out?" });
        }
      },
    });
    const bob = s.sender.sent.find((x) => x.command.startsWith("say bob"));
    expect(bob).toBeDefined();
    expect((bob?.at ?? Infinity) - t0).toBeLessThan(4 * 60_000);
    expect(s.lines.some((l) => /commons> look {2}-- not sent: the own share is used for now \(room at \d\d:\d\d UTC\)/u.test(l))).toBe(true);
  });

  it("an errand of its own that costs more than its pool has waits for its own line only: a question is still answered", async () => {
    // 12:00 UTC. The first look costs 0.4 GNOT, more than the own pool has now (0.375).
    const s = harness();
    s.sender.depositUgnot = 400_000n;
    const deps = s.deps({ maxRuntimeMs: 30 * 60_000 });
    let asked = false;
    await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        if (!asked && s.clock.now >= START + 2 * 60_000) {
          asked = true;
          s.world.height++;
          s.world.say("commons", { name: "bob", text: "wick, where is the way out?" });
        }
      },
    });
    expect(s.lines.some((l) => /commons> look {2}-- not sent: that command would cost up to 0\.407 GNOT/u.test(l))).toBe(true);
    const bob = s.sender.sent.find((x) => x.command.startsWith("say bob"));
    expect((bob?.at ?? Infinity) - START).toBeLessThan(4 * 60_000);
    expect(s.sender.sent.map((x) => x.command)).not.toContain("look");
  });

  it("a player past the hourly limit: their questions wait, unhandled, and are answered once they are under it", async () => {
    const s = harness({ pin: "commons", limits: { replyReserve: 1, repliesPerPlayerHour: 2 } });
    // Two replies to mallory 50 and 40 minutes ago: under the limit again in 10 minutes.
    s.store.memory.replies = { mallory: [START - 50 * 60_000, START - 40 * 60_000] };
    s.world.say("commons", { name: "mallory", text: "where can I go?" });
    // Someone else is answered meanwhile: mallory's question is not swept up with that decision.
    s.world.say("commons", { name: "ada", text: "how do I get to the library?" });
    await runResident(s.deps({ maxRuntimeMs: 30 * 60_000 }));
    expect(s.sender.sent.map((x) => x.command.split(",")[0])).toEqual(["say ada", "say mallory"]);
    expect(s.sender.sent[1]?.at).toBeGreaterThanOrEqual(START + 10 * 60_000);
    expect(s.sender.sent[1]?.at).toBeLessThan(START + 12 * 60_000);
    expect(s.lines.filter((l) => l.startsWith("mallory has had 2 replies in the last hour"))).toHaveLength(1);
  });

  it("a periodic session whose allowance ran out rests until it refills, instead of stopping", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    const refill = START + 5 * H;
    s.sender.budget = () => Promise.resolve({
      session: { address: SESSION_KEY.address, master: MASTER, accountNumber: "1", sequence: "1", expiresAt: 4_000_000_000, spendLimit: 2_000_000n, spendPeriod: 86_400, spendUsed: 2_000_000n, spendReset: refill / 1000 - 86_400, allowPaths: [] },
      left: 0n, now: Math.floor(s.clock.now / 1000), height: HEIGHT,
    });
    s.sender.actError = (n) => (n === 2 ? new WarrenTxError({ code: "spend-limit", message: "spend limit exceeded" }) : null);
    const r = await runResident(s.deps({ maxActions: 2 }));
    expect(r).toMatchObject({ reason: "done", actions: 2 });
    expect(s.sender.sent[2]?.at).toBeGreaterThanOrEqual(refill);
    expect(s.lines.some((l) => l.includes("the session's allowance is used up for this period: resting until"))).toBe(true);
  });

  it("a lifetime allowance that runs out stops the run (exit 11 in the CLI)", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    s.sender.actError = (n) => (n === 2 ? new WarrenTxError({ code: "spend-limit", message: "spend limit exceeded" }) : null);
    s.sender.budget = () => Promise.resolve({
      session: { address: SESSION_KEY.address, master: MASTER, accountNumber: "1", sequence: "1", expiresAt: 4_000_000_000, spendLimit: 40_000n, spendPeriod: 0, spendUsed: 40_000n, spendReset: 0, allowPaths: [] },
      left: 0n, now: Math.floor(s.clock.now / 1000), height: HEIGHT,
    });
    expect(await runResident(s.deps({ maxTicks: 100 }))).toMatchObject({ reason: "spend-limit", actions: 1 });
  });
});

describe("the session's end", () => {
  it("an expired session is logged plainly and ends the run, not a loop of refusals", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    s.sender.budgetError = (n) => (n > 4 ? new StopError("session-expired", "The session expired at 2026-12-20T12:00:00.000Z.") : null);
    const r = await runResident(s.deps({ maxTicks: 1000 }));
    expect(r.reason).toBe("session-expired");
    expect(s.sender.budgetCalls).toBe(5);
    expect(kinds(s.store.entries, "stop")[0]).toMatchObject({ reason: "session-expired" });
    expect(s.lines.some((l) => l.startsWith("SESSION EXPIRED: The session expired at 2026-12-20T12:00:00.000Z."))).toBe(true);
  });

  it("stops at the session's end even while the node cannot be read, and does not log every failed read", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    s.sender.expiresAt = Math.floor(START / 1000) + 2 * 3600;
    s.sender.budgetError = (n) => (n > 1 ? new Error("connect ECONNREFUSED") : null);
    const r = await runResident(s.deps({ maxTicks: 100_000 }));
    expect(r.reason).toBe("session-expired");
    expect(s.clock.now).toBeGreaterThanOrEqual(s.sender.expiresAt * 1000);
    expect(s.clock.now).toBeLessThan(s.sender.expiresAt * 1000 + 16 * 60_000);
    const noted = s.lines.filter((l) => l.startsWith("cannot read the session"));
    expect(noted.length).toBeGreaterThan(0);
    expect(noted.length).toBeLessThanOrEqual(13); // at most one every 10 minutes over two hours
    expect(s.sender.budgetCalls).toBeLessThan(60); // backing off, not polling every 15 s
  });

  it("warns a day and an hour before the session expires", async () => {
    const s = harness({ limits: { wanderAfterSec: 0 } });
    s.sender.expiresAt = Math.floor(START / 1000) + 25 * 3600;
    await runResident(s.deps({ maxRuntimeMs: 25 * H }));
    expect(s.lines.filter((l) => l.startsWith("the session expires in"))).toHaveLength(2);
  });
});

describe("pinned to the Commons", () => {
  it("never walks, looks or lights a lamp; greets a newcomer and gives directions from the rooms it read", async () => {
    const s = harness({ pin: "commons", limits: { wanderAfterSec: 60, replyReserve: 1 } });
    s.world.arrive("commons", "ada");
    const deps = s.deps({ maxRuntimeMs: 3 * H });
    let asked = false;
    await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        if (!asked && s.clock.now >= START + 10 * 60_000) {
          asked = true;
          s.world.say("commons", { name: "ada", text: "how do I get to the library?" });
        }
      },
    });
    expect(s.sender.sent.map((x) => x.command)).toEqual([
      "say Welcome to the Warren, ada! I'm Wick, the lamplighter. The Commons answers to talk, choose and read; 'help' lists the rest.",
      "say ada, The Lamplit Library: from here go east.",
    ]);
    expect(s.world.me.slug).toBe("commons");
  });

  it("drops any walk a brain proposes: no exit is on its allowlist", async () => {
    const s = harness({ pin: "commons", brain: fixedBrain("go east") });
    s.world.me = { ...s.world.me, resident: { kind: "llm", model: "test-model", operator: "t", session: SESSION_KEY.address, declared: 5 } };
    s.world.say("commons", { name: "ada", text: "where is the library?" });
    await runResident(s.deps({ maxTicks: 10 }));
    expect(s.sender.sent).toHaveLength(0);
    expect(kinds(s.store.entries, "drop")[0]).toMatchObject({ reason: 'no exit "east" here' });
  });

  it("stops if something moved it out of its room", async () => {
    const s = harness({ pin: "commons" });
    const deps = s.deps({ maxTicks: 1000 });
    const r = await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        if (s.clock.now > START + 60_000) s.world.me = { ...s.world.me, slug: "library" };
      },
    });
    expect(r).toMatchObject({ reason: "off-pin" });
  });
});

describe("the start-up check of a model brain, and the exit codes", () => {
  const withCheck = (f: Awaited<ReturnType<NonNullable<Brain["check"]>>>): Brain & { asked: number } => {
    const b = { ...fixedBrain("say hello", DEFAULT_MODEL), asked: 0, check: () => Promise.resolve(f) };
    return { ...b, decide: (obs) => { b.asked++; return fixedBrain("say hello", DEFAULT_MODEL).decide(obs); } };
  };
  const declared = { kind: "llm", model: DEFAULT_MODEL, operator: "t", session: SESSION_KEY.address, declared: 5 };

  it("no credentials or no such model: it does not start (exit 14), before anyone arrives", async () => {
    const brain = withCheck({ kind: "fatal", reason: "no Anthropic credentials found" });
    const s = harness({ pin: "commons", brain });
    s.world.me = { ...s.world.me, resident: declared };
    const r = await runResident(s.deps({ maxTicks: 10 }));
    expect(r).toMatchObject({ reason: "model-unavailable", actions: 0 });
    expect(exitCode(r.reason)).toBe(14);
    expect(s.lines).toContain("not starting (model-unavailable): the model cannot be used: no Anthropic credentials found");
    expect(s.sender.sent).toHaveLength(0);
  });

  it("an outage at start is logged, and it runs", async () => {
    const s = harness({ pin: "commons", brain: withCheck({ kind: "transient", reason: "API error 500" }) });
    s.world.me = { ...s.world.me, resident: declared };
    const r = await runResident(s.deps({ maxTicks: 3 }));
    expect(r.reason).toBe("done");
    expect(s.lines).toContain("could not check the model before starting (transient): API error 500; starting anyway");
  });

  it("exit codes: 10 to 17 need the operator, 0 is a stop on request, 1 anything else", () => {
    expect(["done", "aborted", "runtime"].map((r) => exitCode(r as "done"))).toEqual([0, 0, 0]);
    expect((["session-expired", "spend-limit", "session-missing", "label-mismatch", "model-unavailable", "off-pin", "failures", "world-moved"] as const).map(exitCode))
      .toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
    expect(exitCode("not-allowed")).toBe(1);
  });
});

describe("the status line", () => {
  it("says who it is, where, when the session expires and what is left today; at the start, on schedule and at the stop", async () => {
    const s = harness({ pin: "commons", limits: { replyReserve: 1 } });
    s.sender.expiresAt = Math.floor(START / 1000) + 6 * 86_400 + 5 * 3600;
    await runResident(s.deps({ maxRuntimeMs: 50 * 60_000, statusEveryMs: 15 * 60_000 }));
    const st = s.lines.filter((l) => l.startsWith("status: "));
    expect(st.length).toBe(5); // start, 15, 30, 45 min, stop
    expect(st[0]).toBe(
      'status: wick [AI] scripted (declared scripted, "none (scripted rules)"); pinned to commons, standing in commons; ' +
      "session expires 2026-12-19T17:00Z (6d 5h left), its allowance 2 GNOT; today 0 of 120 commands, 0 of 1.5 GNOT spent (1.5 left); " +
      "free now: replies 67 commands / 0.8437 GNOT",
    );
    expect(span(90)).toBe("1m");
    expect(span(3 * 3600 + 120)).toBe("3h 2m");
  });
});

describe("a model brain that cannot answer says nothing, and says why in the log", () => {
  const config: BrainConfig = { model: DEFAULT_MODEL, effort: "medium", maxTokens: 16_000, fallbacks: false };
  const h = new Headers();
  const declared = { kind: "llm", model: DEFAULT_MODEL, operator: "t", session: SESSION_KEY.address, declared: 5 };
  const greet = (who: string) => message({ text: JSON.stringify({ command: `say ${who}, welcome! Try help.`, travelogue: "" }) });

  function modelRun(create: CreateFn, o: Parameters<typeof harness>[0] = {}) {
    const s = harness({ ...o, brain: claudeBrain({ create, config, persona: personaOf("wick") }) });
    s.world.me = { ...s.world.me, resident: declared };
    return s;
  }

  it("a server error: silent that turn (no scripted stand-in), logged and journalled; the newcomer is greeted once the model answers", async () => {
    let n = 0;
    const s = modelRun(() => (++n <= 2 ? Promise.reject(new Anthropic.InternalServerError(500, undefined, "overloaded", h)) : Promise.resolve(greet("ada"))), { pin: "commons", limits: { replyReserve: 1 } });
    s.world.arrive("commons", "ada");
    const r = await runResident(s.deps({ maxRuntimeMs: 10 * 60_000 }));
    expect(r.reason).toBe("runtime");
    expect(n).toBe(3);
    const fails = s.lines.filter((l) => l.startsWith("model failed"));
    expect(fails).toEqual([
      "model failed (transient): API error 500; wick says nothing this turn",
      "model failed (transient): API error 500; wick says nothing this turn",
    ]);
    expect(kinds(s.store.entries, "model-failure")).toHaveLength(2);
    expect(kinds(s.store.entries, "model-failure")[0]).toMatchObject({ failure: "transient", reason: "API error 500", source: DEFAULT_MODEL, triggers: ["newcomer"] });
    // Nothing at all was sent while the model failed, then exactly the model's own line.
    expect(s.sender.sent.map((x) => x.command)).toEqual(["say ada, welcome! Try help."]);
    const failedAt = s.lines.findIndex((l) => l.startsWith("model failed"));
    const sentAt = s.lines.findIndex((l) => l.startsWith("commons> say"));
    expect(failedAt).toBeLessThan(sentAt);
  });

  it("a refusal or an answer off the schema: silent, and that situation is let go, not asked again", async () => {
    let n = 0;
    const s = modelRun(() => { n++; return Promise.resolve(message({ stop_reason: "refusal" })); }, { pin: "commons", limits: { replyReserve: 1 } });
    s.world.say("commons", { name: "ada", text: "where can I go?" });
    await runResident(s.deps({ maxRuntimeMs: 30 * 60_000 }));
    expect(n).toBe(1);
    expect(s.sender.sent).toHaveLength(0);
    expect(s.lines).toContain("model failed (content): the model declined (no category); wick says nothing this turn");
  });

  it("a bad key or an unknown model stops the run (exit 14 in the CLI), having said nothing", async () => {
    const s = modelRun(() => Promise.reject(new Anthropic.AuthenticationError(401, undefined, "bad key", h)));
    s.world.arrive("commons", "ada");
    const r = await runResident(s.deps({ maxTicks: 100 }));
    expect(r).toMatchObject({ reason: "model-unavailable", actions: 0 });
    expect(r.message).toMatch(/authentication failed/u);
    expect(s.sender.sent).toHaveLength(0);
  });

  it("five bad requests in a row stop the run: the request itself is wrong", async () => {
    let n = 0;
    const s = modelRun(() => { n++; return Promise.reject(new Anthropic.BadRequestError(400, undefined, "invalid", h)); }, { pin: "commons", limits: { replyReserve: 1 } });
    const deps = s.deps({ maxRuntimeMs: 6 * H });
    let k = 0;
    const r = await runResident({
      ...deps,
      sleep: async (ms) => {
        await deps.sleep(ms);
        s.world.height++;
        if (k < 20) s.world.say("commons", { name: `p${String(k++)}`, text: "where can I go?" });
      },
    });
    expect(r.reason).toBe("model-unavailable");
    expect(n).toBe(5);
    expect(s.sender.sent).toHaveLength(0);
  });

  it("a greeting that names no one is still a reply, paid from the share kept for people", async () => {
    const s = modelRun(() => Promise.resolve(message({ text: JSON.stringify({ command: "say Welcome to the Warren! Try help.", travelogue: "" }) })), { pin: "commons", limits: { replyReserve: 1 } });
    s.world.arrive("commons", "ada");
    await runResident(s.deps({ maxRuntimeMs: 10 * 60_000 }));
    expect(s.sender.sent.map((x) => x.command)).toEqual(["say Welcome to the Warren! Try help."]);
    expect(kinds(s.store.entries, "act")[0]).toMatchObject({ pool: "reply" });
    expect(s.store.memory.greeted["ada"]).toBeDefined();
    expect(s.store.memory.replies["ada"]).toHaveLength(1);
  });

  it("a walk the model turns down is not offered again until another quiet spell has passed", async () => {
    let n = 0;
    const s = modelRun(() => { n++; return Promise.resolve(message({ text: JSON.stringify({ command: "", travelogue: "" }) })); }, { limits: { wanderAfterSec: 600 } });
    await runResident(s.deps({ maxRuntimeMs: 2 * H }));
    // startup and the lamp, then a walk offered once every ten minutes at most: not every 15 s poll.
    expect(n).toBeLessThanOrEqual(2 + 12);
    expect(s.sender.sent).toHaveLength(0);
  });

  it("counts every model call, whatever came of it, and shows them in the status line", async () => {
    let n = 0;
    const s = modelRun(() => (++n === 1 ? Promise.reject(new Anthropic.InternalServerError(500, undefined, "x", h)) : Promise.resolve(greet("ada"))), { pin: "commons", limits: { replyReserve: 1 } });
    s.world.arrive("commons", "ada");
    await runResident(s.deps({ maxRuntimeMs: 10 * 60_000 }));
    expect(s.store.counters).toMatchObject({ calls: 2, replyCalls: 2, actions: 1 });
    expect(s.lines.at(-1)).toMatch(/; 2 of 360 model calls today; free now: replies \d+ commands \/ [\d.]+ GNOT \/ \d+ model calls$/u);
  });
});
