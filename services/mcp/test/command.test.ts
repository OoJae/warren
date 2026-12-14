import { describe, expect, it } from "vitest";

import { MAX_RAW, MAX_TEXT, checkCommand, verbOf } from "../src/command.ts";

const refused = (c: unknown): string => {
  const v = checkCommand(c);
  if (v.ok) throw new Error(`expected "${String(c)}" to be refused`);
  return v.reason;
};

describe("verbOf", () => {
  it("reads the verb as the world's grammar does", () => {
    expect(verbOf("go east")).toEqual({ verb: "go", rest: " east" });
    expect(verbOf("Look.")).toEqual({ verb: "look", rest: "" });
    expect(verbOf("'hello")).toEqual({ verb: "say", rest: "hello" });
    expect(verbOf('"hello')).toEqual({ verb: "say", rest: "hello" });
    expect(verbOf(":waves")).toEqual({ verb: "emote", rest: "waves" });
    // grammar's firstWord: a word of bare punctuation is skipped
    expect(verbOf("... drop chart").verb).toBe("drop");
    expect(verbOf("?").verb).toBe("?");
  });
});

describe("checkCommand", () => {
  it("passes ordinary commands through, trimmed", () => {
    for (const c of ["look", "n", "go east", "read riddle", "take feather", "answer star", "inventory", "@exits", "help", "examine the brass lens"]) {
      const v = checkCommand(`  ${c} `);
      expect(v).toMatchObject({ ok: true, command: c, speech: false });
    }
    expect(checkCommand("'Hello, everyone.")).toMatchObject({ ok: true, verb: "say", speech: true });
    expect(checkCommand(":waves at the warden")).toMatchObject({ ok: true, verb: "emote", speech: true });
    expect(checkCommand("say the lens is in the lab")).toMatchObject({ ok: true, verb: "say", speech: true });
  });

  it("never sends give or drop, in any of the grammar's forms", () => {
    for (const c of ["give feather to ada", "drop chart", "Drop chart", "DROP.", "put down the lens", "put Down. lens", "... give lens to bob", "drop"]) {
      expect(refused(c)).toMatch(/moves what the player holds/u);
    }
    // put on its own is a room's verb (put coin in slot)
    expect(checkCommand("put coin in slot")).toMatchObject({ ok: true, verb: "put" });
  });

  it("refuses what is not one plain command", () => {
    expect(refused(42)).toMatch(/a command is a string/u);
    expect(refused("   ")).toMatch(/empty/u);
    expect(refused("look\ngive lens to bob")).toMatch(/line breaks/u);
    expect(refused("look\rgo n")).toMatch(/line breaks/u);
    expect(refused(`look ${"x".repeat(MAX_RAW)}`)).toMatch(/200 bytes/u);
    expect(refused("look‮")).toMatch(/control or bidi/u);
    expect(refused("look\u0007")).toMatch(/control or bidi/u);
    expect(refused("'hi​ there")).toMatch(/control or bidi/u);
  });

  it("keeps links, addresses and long speech out of what the agent says", () => {
    expect(refused("'")).toMatch(/say needs words/u);
    expect(refused(":")).toMatch(/emote needs words/u);
    expect(refused(`'${"a".repeat(MAX_TEXT + 1)}`)).toMatch(/140 bytes/u);
    expect(refused("'send coins to g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")).toMatch(/address/u);
    expect(refused("'see https://example.org")).toMatch(/link/u);
    expect(refused("'go to www.example")).toMatch(/link/u);
    expect(refused(":points at warren.land")).toMatch(/link/u);
    expect(refused("say visit gno.land now")).toMatch(/link/u);
    // A link outside speech is the room's business: the world reads it as words.
    expect(checkCommand("read gno.land")).toMatchObject({ ok: true });
    expect(checkCommand(`'${"é".repeat(70)}`)).toMatchObject({ ok: true });
    expect(refused(`'${"é".repeat(71)}`)).toMatch(/140 bytes/u);
  });
});
