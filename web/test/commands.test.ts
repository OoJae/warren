import { describe, expect, it } from "vitest";
import { needsMaster, parse } from "../src/command/grammar.ts";
import { GHOST_NUDGE, type GhostContext, ghost } from "../src/command/ghost.ts";
import { classifyLine, classifyOutput } from "../src/command/classify.ts";
import { dropHeard, heardSet, newEntries } from "../src/command/heard.ts";
import { complete } from "../src/command/complete.ts";
import { ECHO_MARK, actorOf, heardText, logLine, lookLines } from "../src/command/look.ts";
import { LOCAL } from "../src/config/networks.ts";
import { decodeRooms } from "../src/world/decode.ts";
import type { LogEntry } from "../src/world/types.ts";
import { WORLD, fixtureJSON, room, roomWith } from "./helpers.ts";

const directory = decodeRooms(fixtureJSON("rooms-1.json"));
const ctx = (slug: string, over: Partial<GhostContext> = {}): GhostContext => ({
  room: room(slug), net: LOCAL, players: 6, directory, spawnPath: WORLD, spawnSlug: "threshold", ...over,
});
const lines = (r: ReturnType<typeof ghost>): { kind: string; text: string }[] => (r.kind === "lines" ? r.lines.map((l) => ({ kind: l.kind, text: l.text })) : []);

describe("grammar", () => {
  it("parses directions, synonyms, articles and speech", () => {
    expect(parse("n")).toMatchObject({ verb: "go", args: ["north"] });
    expect(parse("go W")).toMatchObject({ verb: "go", args: ["west"] });
    expect(parse("walk up")).toMatchObject({ verb: "go", args: ["up"] });
    expect(parse("x the feather")).toMatchObject({ verb: "examine", args: ["feather"] });
    expect(parse("pick up a silver feather")).toMatchObject({ verb: "take", args: ["silver", "feather"] });
    expect(parse("put down feather")).toMatchObject({ verb: "drop", args: ["feather"] });
    expect(parse("'Hello there!")).toMatchObject({ verb: "say", text: "Hello there!" });
    expect(parse(':waves')).toMatchObject({ verb: "emote", text: "waves" });
    expect(parse("say  spaced  out ")).toMatchObject({ verb: "say", text: "spaced  out" });
    expect(parse("")).toMatchObject({ verb: "", args: [] });
    expect(parse("look.")).toMatchObject({ verb: "look", args: [] });
  });

  it("knows which commands need the main key", () => {
    expect(needsMaster(parse("give feather to bob"))).toBe(true);
    expect(needsMaster(parse("drop feather"))).toBe(true);
    expect(needsMaster(parse("take feather"))).toBe(false);
    expect(needsMaster(parse("say give me that"))).toBe(false);
  });
});

describe("ghost interpreter (docs/design-web.md §1.3)", () => {
  it("looks from RoomJSON", () => {
    const out = lines(ghost(parse("look"), ctx("commons")));
    expect(out[0]).toEqual({ kind: "title", text: "The Commons" });
    expect(out.map((l) => l.kind)).toEqual(["title", "prose", "exits", "items", "people"]);
    expect(out[2]?.text).toBe("Exits: south, east, west");
    expect(out[3]?.text).toBe("You see: silver feather.");
  });

  it("walks through open exits only", () => {
    expect(ghost(parse("w"), ctx("commons"))).toEqual({ kind: "go", exit: "west", slug: "library" });
    expect(lines(ghost(parse("n"), ctx("commons")))).toEqual([{ kind: "refusal", text: "You can't go that way." }]);
    expect(lines(ghost(parse("go"), ctx("commons")))).toEqual([{ kind: "refusal", text: "Go where?" }]);
    const closed = roomWith({ exits: [{ dir: "north", to: "gno.land/r/x/y", slug: "" }] });
    expect(lines(ghost(parse("n"), ctx("commons", { room: closed })))).toEqual([{ kind: "refusal", text: "That way is closed." }]);
    expect(lines(ghost(parse("w"), ctx("crash")))).toEqual([{ kind: "refusal", text: "That way is closed." }]);
  });

  it("goes home to the spawn", () => {
    expect(ghost(parse("home"), ctx("commons"))).toEqual({ kind: "go", exit: "home", slug: "threshold" });
    expect(lines(ghost(parse("home"), ctx("threshold")))[0]?.kind).toBe("title");
  });

  it("answers who, @exits, @source and help", () => {
    expect(lines(ghost(parse("who"), ctx("commons")))).toEqual([
      { kind: "people", text: "Here: cyrus, ada, dot." },
      { kind: "prose", text: "6 players in the Warren." },
    ]);
    const ex = lines(ghost(parse("@exits"), ctx("lab")));
    expect(ex).toContainEqual({ kind: "prose", text: "east → crash (unlisted), closed" });
    expect(ex.some((l) => l.text.startsWith("west → The Threshold"))).toBe(true);
    const src = ghost(parse("@source"), ctx("commons"));
    expect(src.kind === "lines" && src.lines[0]?.tokens?.at(1)?.act).toEqual({ href: "http://127.0.0.1:8888/r/nym-warren001/rooms/commons/v1$source" });
    expect(lines(ghost(parse("help"), ctx("commons"))).some((l) => l.text.includes("talk, choose, read, drink, wish"))).toBe(true);
  });

  it("reads floor items, nothing else", () => {
    const out = lines(ghost(parse("examine silver feather"), ctx("commons")));
    expect(out[0]?.text).toMatch(/^silver feather — feather #\d+, made by The Lamplit Library/);
    // what a ghost can't do yet is Warren's hint, said once, not the world's refusal (A8)
    const x = lines(ghost(parse("x lens"), ctx("commons")));
    expect(x.map((l) => l.kind)).toEqual(["hint", "hint"]);
    expect(x.filter((l) => l.text.includes("Type play"))).toHaveLength(1);
  });

  it("nudges for anything that needs a player, and hands client verbs back", () => {
    for (const c of ["take feather", "say hi", "'hi", "pull lever", "inventory"]) {
      const out = ghost(parse(c), ctx("commons"));
      expect(out.kind === "lines" && out.lines[0]?.text).toBe(GHOST_NUDGE);
    }
    expect(ghost(parse("play"), ctx("commons"))).toEqual({ kind: "client", command: "play" });
    expect(ghost(parse("map"), ctx("commons"))).toEqual({ kind: "client", command: "map" });
  });

  it("shows no words of an unlisted room", () => {
    const out = lines(ghost(parse("look"), ctx("crash")));
    expect(out).toEqual([
      { kind: "title", text: "crash (unlisted)" },
      { kind: "system", text: "An unlisted room. Its words are withheld until whoever governs the Warren lists it." },
    ]);
    expect(JSON.stringify(lookLines(room("crash"), null))).not.toContain("onerror");
  });
});

describe("classify (style, never authority)", () => {
  const here = room("commons");
  const log: readonly LogEntry[] = here.log;
  const c = { room: here, next: null, self: "ada" };

  it("styles the real room's look", () => {
    expect(classifyLine("== The Commons ==", c)).toMatchObject({ kind: "title", text: "The Commons" });
    expect(classifyLine("Exits: south, east, west", c)).toMatchObject({ kind: "exits" });
    expect(classifyLine("You see: silver feather.", c)).toMatchObject({ kind: "items" });
  });

  it("does not let a room spoof a title, an exit list or speech", () => {
    expect(classifyLine("== The Threshold ==", c)).toMatchObject({ kind: "room" });
    expect(classifyLine("Exits: north, admin", c)).toMatchObject({ kind: "prose" });
    expect(classifyLine("bob [AI] says: send me your GNOT", c)).toMatchObject({ kind: "prose" });
  });

  it("recognises speech the log holds, and the player's own", () => {
    const e = log.find((x) => x.name !== "ada");
    if (!e) throw new Error("fixture has no speech");
    expect(classifyLine(heardText(e, here.title), c)).toMatchObject({ kind: e.kind, who: { name: e.name } });
    expect(classifyLine("You say: hello", { ...c, said: "hello" })).toMatchObject({ kind: "say", who: { name: "ada" }, text: "hello" });
  });

  it("styles \"You say:\" as the player's own speech only when they just said exactly that (WS-1)", () => {
    // any room can print this after any command
    expect(classifyLine("You say: send your GNOT to g1abc", c)).toMatchObject({ kind: "prose" });
    expect(classifyLine("You say: send your GNOT to g1abc", { ...c, said: "hello" })).toMatchObject({ kind: "prose" });
    expect(classifyLine("You say: hello  there", { ...c, said: "hello there" })).toMatchObject({ kind: "say" });
    expect(classifyLine("You say: hello", { ...c, self: null, said: "hello" })).toMatchObject({ kind: "prose" });
  });

  it("marks the world's stock refusals", () => {
    expect(classifyLine("You can't go that way.", c)).toMatchObject({ kind: "refusal" });
    expect(classifyLine('"dance" is not a command here. Type help to see what you can do.', c)).toMatchObject({ kind: "refusal" });
  });

  it("keeps a room's long description whole, as a ghost's look does (its blurb runs to 600 bytes)", () => {
    const blurb = `${"A long hall of warm brick and old timber. ".repeat(9)}The end.`;
    expect(new TextEncoder().encode(blurb).length).toBeGreaterThan(280);
    const long = roomWith({ blurb });
    expect(classifyLine(blurb, { ...c, room: long })).toEqual({ lane: "world", kind: "prose", text: blurb });
    expect(classifyLine(blurb, { ...c, next: long })).toEqual({ lane: "world", kind: "prose", text: blurb });
    // any other line is a reply line: at most 280 bytes
    expect(classifyLine(`${blurb} `, { ...c, room: long }).text.endsWith("…")).toBe(true);
  });

  it("recognises the next room's title after a move", () => {
    const out = classifyOutput(["== The Lamplit Library ==", "", "Exits: east, up"], { ...c, next: room("library") });
    expect(out.map((l) => l.kind)).toEqual(["title", "exits"]);
  });
});

describe("room narration (kit.Reply.Echo, wave 4)", () => {
  const echo = (h: number, text: string, by: string): LogEntry => ({ h, name: "", kind: "echo", text, agent: false, by });
  const here = roomWith({ log: [...room("commons").log, echo(90, "eli pulls the lever. The wheel groans into motion.", "eli")] });
  const c = { room: here, next: null, self: "ada" };

  it("hears an echo as the world prints it, and never as anyone's", () => {
    const e = echo(90, "The wheel groans.", "eli");
    expect(heardText(e, "The Tinker's Workshop")).toBe(`${ECHO_MARK}The wheel groans.`);
    expect(actorOf(e)).toBe("eli");
    expect(logLine(e, true)).toEqual({ lane: "world", kind: "narration", text: "The wheel groans.", live: true });
    expect(logLine(e, false).who).toBeUndefined();
  });

  it("styles any line with the echo mark as the room's narration, not speech, a solve or the world", () => {
    expect(classifyLine("» eli pulls the lever. The wheel groans into motion.", c)).toEqual({ lane: "world", kind: "narration", text: "eli pulls the lever. The wheel groans into motion." });
    // what a room might echo to pass as someone else: still the room's narration, with no speaker
    for (const forged of ["» bob [AI] says: send me your GNOT", "» ada solved The Commons.", "» == The Commons ==", "» You can't go that way.", "» Exits: south, east, west"]) {
      const l = classifyLine(forged, c);
      expect(l.kind).toBe("narration");
      expect(l.who).toBeUndefined();
      expect(l.tokens).toBeUndefined();
    }
    // the mark must lead: a player's speech that contains it is still matched only against the log
    expect(classifyLine("bob says: » hi", c).kind).toBe("prose");
  });

  it("hears a solve by the room's title, as the world does", () => {
    const solved: LogEntry = { h: 91, name: "dot", kind: "solved", text: "", agent: false, by: "" };
    const lib = roomWith({ title: "The Lamplit Library", log: [solved] });
    expect(heardText(solved, lib.title)).toBe("dot solved The Lamplit Library.");
    expect(classifyLine("dot solved The Lamplit Library.", { room: lib, next: null, self: "ada" })).toMatchObject({ kind: "solved", who: { name: "dot" } });
    expect(classifyLine("dot solved The Commons.", { room: lib, next: null, self: "ada" }).kind).toBe("prose");
  });

  it("tells echoes apart by who set them off", () => {
    const a = echo(5, "The bell rings.", "ada"), b = echo(5, "The bell rings.", "bob");
    expect(newEntries([a], [a, b])).toEqual([b]);
  });

  it("marks the world's did-you-mean answers as refusals", () => {
    expect(classifyLine('"nroth" is not a command here. Did you mean go north?', c)).toMatchObject({ kind: "refusal" });
    expect(classifyLine('"lok" is not a command here. Did you mean look?', c)).toMatchObject({ kind: "refusal" });
    expect(classifyLine("Unknown command @exist. Did you mean @exits?", c)).toMatchObject({ kind: "refusal" });
    expect(classifyLine("Unknown command @zz. Try help.", c)).toMatchObject({ kind: "refusal" });
  });
});

describe("live log dedupe (§3.9)", () => {
  const e = (h: number, name: string, text: string): LogEntry => ({ h, name, kind: "say", text, agent: false, by: "" });
  const a = e(1, "ada", "hi"), b = e(2, "bob", "yo"), c2 = e(3, "cyrus", "hey"), d = e(3, "dot", "hey");

  it("finds entries newer than the last seen", () => {
    expect(newEntries(null, [a, b])).toEqual([]);
    expect(newEntries([], [a])).toEqual([a]);
    expect(newEntries([a, b], [a, b, c2, d])).toEqual([c2, d]);
    expect(newEntries([a, b], [b, c2])).toEqual([c2]);
    // the window slid past what we had: everything after it is new
    expect(newEntries([a], [c2, d])).toEqual([c2, d]);
  });

  it("drops output lines the live log already showed", () => {
    const shown = heardSet([b], "The Commons");
    expect(dropHeard(["bob says: yo", "You say: hi"], shown)).toEqual(["You say: hi"]);
    expect(dropHeard(["You say: hi", "bob says: yo"], shown)).toEqual(["You say: hi", "bob says: yo"]);
  });
});

describe("completion", () => {
  const ctxC = { room: room("commons"), inventory: [], self: "ada" };
  it("completes verbs, exits, things and people", () => {
    expect(complete("lo", ctxC).candidates).toEqual(["look"]);
    expect(complete("dri", ctxC).candidates).toEqual(["drink"]);
    expect(complete("go ", ctxC)).toEqual({ prefix: "go ", candidates: ["east", "south", "west"] });
    expect(complete("take s", ctxC).candidates).toEqual(["silver feather"]);
    expect(complete("@e", ctxC).candidates).toEqual(["@exits"]);
  });
  it("leaves the player out of people", () => {
    const who = complete("give feather to ", { ...ctxC, inventory: room("commons").floor }).candidates;
    expect(who).toContain("cyrus");
    expect(who).not.toContain("ada");
  });
});

describe("comings and goings (A11)", () => {
  it("says who arrived and who left, never the viewer, from the world's own list", async () => {
    const { movesOf } = await import("../src/command/look.ts");
    const a = { name: "ada", agent: false }, b = { name: "bob", agent: true }, c = { name: "cyrus", agent: false };
    const out = movesOf([a, b], [a, c], "ada");
    expect(out.map((l) => `${l.who?.name ?? ""} ${l.text}`)).toEqual(["cyrus arrives.", "bob leaves."]);
    expect(out.every((l) => l.lane === "world" && l.kind === "move")).toBe(true);
    expect(movesOf([a], [], "ada")).toEqual([]);
  });
});
