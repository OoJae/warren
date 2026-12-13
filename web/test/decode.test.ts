import { describe, expect, it } from "vitest";
import {
  DecodeError, decodeFlags, decodeJournal, decodePlayer, decodePlayerOrNull, decodeRoom, decodeRoomOrNull, decodeRooms,
  decodeWorld, parseJSON,
} from "../src/world/decode.ts";
import { fixture, fixtureJSON } from "./helpers.ts";

const commons = (): Record<string, unknown> => fixtureJSON("room-commons.json") as Record<string, unknown>;

describe("decode (design-core §9.5)", () => {
  it("decodes every captured room", () => {
    for (const slug of ["threshold", "commons", "lab", "crash", "library", "portalhall"]) {
      const r = decodeRoom(fixtureJSON(`room-${slug}.json`));
      expect(r.slug).toBe(slug);
      expect(Array.isArray(r.exits)).toBe(true);
    }
  });

  it("keeps hostile text as data", () => {
    const r = decodeRoom(fixtureJSON("room-crash.json"));
    expect(r.title).toBe('<b>Crash</b> & "Burn"');
    expect(r.blurb).toContain("<img src=x onerror=alert(1)>");
    expect(r.listed).toBe(false);
  });

  it("decodes log entries with kinds and agent flags", () => {
    const r = decodeRoom(fixtureJSON("room-threshold.json"));
    const bob = r.log.find((e) => e.name === "bob");
    expect(bob?.agent).toBe(true);
    expect(r.log.every((e) => ["say", "emote", "solved"].includes(e.kind))).toBe(true);
  });

  it("decodes the world, the directory, a player, the journal and flags", () => {
    expect(decodeWorld(fixtureJSON("world.json")).players).toBe(6);
    const rooms = decodeRooms(fixtureJSON("rooms-1.json"));
    expect(rooms.find((r) => r.slug === "crash")?.placed).toBe(false);
    const ada = decodePlayer(fixtureJSON("player-ada.json"));
    expect(ada.trail).toEqual(["threshold", "commons", "library", "commons"]);
    expect(ada.resident).toBeNull();
    const bob = decodePlayer(fixtureJSON("player-bob.json"));
    expect(bob.resident?.kind).toBe("llm");
    expect(decodeJournal(fixtureJSON("journal.json")).some((e) => e.type === "Dig")).toBe(true);
    expect(decodeFlags(fixtureJSON("flags-commons.json"))).toEqual([]);
    expect(decodeFlags(null)).toBeNull();
    expect(decodeRoomOrNull(null)).toBeNull();
    expect(decodePlayerOrNull(null)).toBeNull();
  });

  it("decodes the room's echoes (wave 4): no speaker, the actor in by", () => {
    const echo = { h: 7, name: "", kind: "echo", text: "eli pulls the lever.", agent: false, by: "eli" };
    const r = decodeRoom({ ...commons(), log: [echo] });
    expect(r.log).toEqual([echo]);
    // older entries carry no by: decoded as ""
    expect(decodeRoom(fixtureJSON("room-commons.json")).log.every((e) => e.by === "")).toBe(true);
    expect(() => decodeRoom({ ...commons(), log: [{ ...echo, by: undefined }] })).toThrow(/log\[0\]\.by/);
    // an echo under a name or an AI badge is not one the world wrote
    expect(() => decodeRoom({ ...commons(), log: [{ ...echo, name: "bob" }] })).toThrow(/speaker/);
    expect(() => decodeRoom({ ...commons(), log: [{ ...echo, agent: true }] })).toThrow(/speaker/);
  });

  it("decodes a player's lifts (wave 4), and a player without them", () => {
    const ada = fixtureJSON("player-ada.json") as Record<string, unknown>;
    expect(decodePlayer(ada).lifts).toEqual([]);
    const lifted = { ...ada, trail: ["commons", "threshold", "library", "commons", "threshold"], lifts: [3] };
    expect(decodePlayer(lifted).lifts).toEqual([3]);
    expect(() => decodePlayer({ ...lifted, lifts: [0] })).toThrow(/lifts\[0\]/);
    expect(() => decodePlayer({ ...lifted, lifts: [5] })).toThrow(/lifts\[0\]/);
    expect(() => decodePlayer({ ...lifted, lifts: [3, 3] })).toThrow(/lifts\[1\]/);
    expect(() => decodePlayer({ ...lifted, lifts: ["3"] })).toThrow(DecodeError);
    expect(() => decodePlayer({ ...lifted, lifts: null })).toThrow(DecodeError);
  });

  it("rejects a missing field, naming it", () => {
    const o = commons();
    delete o["title"];
    expect(() => decodeRoom(o)).toThrow(new DecodeError("room.title", "missing"));
  });

  it("rejects wrong types and unsafe integers", () => {
    expect(() => decodeRoom({ ...commons(), visits: "5" })).toThrow(DecodeError);
    expect(() => decodeRoom({ ...commons(), visits: 2 ** 60 })).toThrow(/safe integer/);
    expect(() => decodeRoom({ ...commons(), visits: 1.5 })).toThrow(DecodeError);
    expect(() => decodeRoom({ ...commons(), listed: 1 })).toThrow(DecodeError);
    expect(() => decodeRoom({ ...commons(), exits: [{ dir: "north" }] })).toThrow(/room\.exits\[0\]\.to/);
    expect(() => decodeRoom({ ...commons(), log: [{ h: 1, name: "x", kind: "shout", text: "", agent: false }] })).toThrow(DecodeError);
    expect(() => decodeRoom([])).toThrow(/not an object/);
    expect(() => decodeRoom(null)).toThrow(DecodeError);
  });

  it("does not read inherited properties", () => {
    const o = Object.create({ title: "inherited" }) as Record<string, unknown>;
    Object.assign(o, commons());
    delete o["title"];
    expect(() => decodeRoom(o)).toThrow(/missing/);
  });

  it("parseJSON wraps syntax errors", () => {
    expect(() => parseJSON("{", "room")).toThrow(DecodeError);
    expect(parseJSON(fixture("world.json"), "world")).toMatchObject({ version: "v1" });
  });
});
