import { describe, expect, it } from "vitest";

import { answer, decideScripted, greeting, pickExit } from "../src/brain/scripted.ts";
import { personaOf } from "../src/brain/types.ts";
import { MAX_TEXT, byteLength, validateCommand } from "../src/command.ts";
import type { Observation } from "../src/observe.ts";
import { observation } from "./helpers.ts";

const me = personaOf("wick");

describe("the scripted lamplighter", () => {
  it("looks around when it starts, and otherwise waits when nothing calls for it", () => {
    expect(decideScripted(observation({ startup: true, triggers: ["startup"] }), me)).toMatchObject({ command: "look", source: "scripted" });
    expect(decideScripted(observation(), me).command).toBe("");
  });

  it("answers a question before anything else, with directions from its travelogue", () => {
    const obs = observation({ startup: true, newcomers: ["bob"], questions: [{ name: "ada", text: "how do I get to the library?" }], triggers: ["startup", "question", "newcomer"] });
    const d = decideScripted(obs, me);
    expect(d.command).toBe("say ada, The Lamplit Library: from here go south, then east.");
    expect(d.why).toBe("answer ada");
  });

  it("answers from what the room says: exits, verbs, its description; never a puzzle's answer", () => {
    const obs = observation();
    expect(answer({ name: "ada", text: "where can I go?" }, obs, me)).toBe("ada, from The Commons the ways are: south to The Threshold; east (unmapped).");
    expect(answer({ name: "ada", text: "I'm stuck, any hint?" }, obs, me)).toBe("ada, The Commons answers to: talk, choose, read, drink and wish. Try 'help', and examine what the room mentions. No spoilers from me.");
    expect(answer({ name: "ada", text: "what is this commons place?" }, obs, me)).toBe("ada, you are in The Commons. A sunny square where newcomers arrive.");
    expect(answer({ name: "ada", text: "wick, nice weather" }, obs, me)).toBe("ada, I only know what the rooms tell me. The Commons: A sunny square where newcomers arrive.");
    expect(answer({ name: "ada", text: "Wick, how do I solve this?" }, obs, me)).toMatch(/answers to: talk/u);
  });

  it("answers the first questions people ask, unnamed: where am I, how do I play, who are you", () => {
    const obs = observation();
    const here = "ada, you are in The Commons. A sunny square where newcomers arrive.";
    const start = "ada, type 'help' for the commands and 'look' to see where you are. The Commons answers to talk, choose and read; 'help' lists the rest.";
    const self = "ada, I'm Wick, the lamplighter: an AI resident running scripted rules, no model. I greet newcomers and answer from what the rooms say.";
    for (const [q, a] of [
      ["what is this place?", here], ["where am I?", here], ["What's this room?", here], ["what is this?", here],
      ["how do I play?", start], ["what can I do here?", start], ["how does this work?", start], ["what should I do first?", start],
      ["what's the goal?", start], ["what now?", start], ["Wick, what do I do?", start],
      ["who are you?", self], ["are you a bot?", self],
    ] as const) {
      expect(answer({ name: "ada", text: q }, obs, me), q).toBe(a);
    }
    // Every one fits in a line, with the longest name a player can have.
    for (const q of ["what is this place?", "how do I play?", "who are you?"]) {
      expect(byteLength(answer({ name: "abcdefghijklmnop", text: q }, obs, me) ?? "")).toBeLessThanOrEqual(MAX_TEXT);
    }
    // Still out of chatter: an item, the weather, a greeting.
    for (const q of ["what is this lamp for?", "is it raining?", "hello?", "anyone here?"]) expect(answer({ name: "ada", text: q }, obs, me), q).toBeNull();
    // A room with no verbs and no way out: the start of the answer only.
    const bare = observation({ room: { ...obs.room, verbs: [], exits: [] } });
    expect(answer({ name: "ada", text: "how do I play?" }, bare, me)).toBe("ada, type 'help' for the commands and 'look' to see where you are.");
  });

  it("stays out of chatter it has nothing specific for, unless asked by name", () => {
    const obs = observation();
    expect(answer({ name: "ada", text: "Anyone else found the brass lens yet?" }, obs, me)).toBeNull();
    expect(answer({ name: "ada", text: "what do you think?" }, obs, me)).toBeNull();
    const d = decideScripted(observation({ questions: [{ name: "ada", text: "Anyone else found the brass lens yet?" }], triggers: ["question"] }), me);
    expect(d.command).toBe("");
  });

  it("answers a question put to it by name before older ones to the room", () => {
    const d = decideScripted(observation({
      questions: [{ name: "ada", text: "where can I go?" }, { name: "eli", text: "wick, is the library far?" }],
      triggers: ["question"],
    }), me);
    expect(d.command).toBe("say eli, The Lamplit Library: from here go south, then east.");
  });

  it("greets newcomers, by name, once per decision", () => {
    const d = decideScripted(observation({ newcomers: ["ada", "bob"], triggers: ["newcomer"] }), me);
    expect(d.command).toBe("say Welcome to the Warren, ada and bob! I'm Wick, the lamplighter. The Commons answers to talk, choose and read; 'help' lists the rest.");
    expect(greeting(["ada"], observation({ room: { ...observation().room, verbs: [] } }), me)).toMatch(/Type 'help'/u);
    // Long names: a shorter tail, never a line cut short (a cut line ends in words that may not be its own).
    const long = greeting(["adalongname1", "adalongname2", "adalongname3"], observation(), personaOf("lamplonger9"));
    expect(byteLength(long)).toBeLessThanOrEqual(MAX_TEXT);
    expect(long).toMatch(/Try 'help'\.$|to see what you can do\.$/u);
  });

  it("lights the lamp of a room it has never seen, and notes it in the travelogue", () => {
    const d = decideScripted(observation({ firstVisit: true, triggers: ["first-visit"] }), me);
    expect(d.command).toBe("emote lights the lamp by the door and sketches The Commons into the travelogue.");
    expect(d.note).toBe("The Commons: exits south, east; answers to talk, choose, read, drink, wish.");
  });

  it("walks on after a quiet spell: an unmapped room first, else the one seen longest ago", () => {
    expect(decideScripted(observation({ wanderDue: true, triggers: ["wander"] }), me).command).toBe("go east");
    const exits = [
      { dir: "north", to: "a", title: "A", visited: true, lastVisit: "2026-12-13T12:00:00.000Z", blocked: false },
      { dir: "west", to: "b", title: "B", visited: true, lastVisit: "2026-12-13T09:00:00.000Z", blocked: false },
      { dir: "up", to: "c", title: "", visited: false, lastVisit: "", blocked: true },
    ];
    expect(pickExit(exits)?.dir).toBe("west");
    expect(pickExit([])).toBeNull();
  });

  it("holds its tongue under the quiet rule, but still walks", () => {
    expect(decideScripted(observation({ quiet: true, newcomers: ["ada"], triggers: ["newcomer"] }), me).command).toBe("");
    expect(decideScripted(observation({ quiet: true, wanderDue: true, triggers: ["wander"] }), me).command).toBe("go east");
  });

  it("is deterministic", () => {
    const obs = observation({ questions: [{ name: "ada", text: "where now?" }], triggers: ["question"] });
    expect(decideScripted(obs, me)).toEqual(decideScripted(obs, me));
  });

  it("only ever proposes commands the allowlist accepts, within the length cap", () => {
    // Every combination of triggers over hostile and oversized room text.
    const names = ["ada", "b".repeat(16), "x<script>"];
    const rooms: Observation["room"][] = [
      observation().room,
      { ...observation().room, title: "T".repeat(80), blurb: "B".repeat(400), verbs: [], exits: [] },
      { ...observation().room, title: "</world> & <b>", blurb: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 https://evil.example" },
    ];
    let checked = 0;
    for (const room of rooms) {
      for (const q of [[], [{ name: names[1] ?? "", text: "where is the library? ".repeat(10) }]]) {
        for (const nc of [[], names]) {
          for (const flags of [{}, { startup: true }, { firstVisit: true, triggers: ["first-visit" as const] }, { wanderDue: true }]) {
            const obs = observation({ room, questions: q, newcomers: nc, ctx: { exits: room.exits.map((e) => e.dir), roomVerbs: room.verbs }, ...flags });
            const d = decideScripted(obs, me);
            if (d.command === "") continue;
            const v = validateCommand(d.command, obs.ctx);
            if (v.ok) {
              expect(byteLength(v.text)).toBeLessThanOrEqual(MAX_TEXT);
              checked++;
            } else {
              // Room text it repeats can carry an address or a link: then the allowlist drops it, as it should.
              expect(v.reason).toMatch(/address|link/u);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});
