import { describe, expect, it } from "vitest";

import { MAX_TEXT, allowedShapes, byteLength, clipText, roomVerbs, validateCommand, type CommandContext } from "../src/command.ts";

const ctx: CommandContext = { exits: ["south", "east", "garden"], roomVerbs: roomVerbs(["talk", "choose", "read", "take", "go", "get", "pick"], true) };

const ok = (input: string): string => {
  const v = validateCommand(input, ctx);
  if (!v.ok) throw new Error(`refused ${input}: ${v.reason}`);
  return v.command;
};
const refused = (input: unknown): string => {
  const v = validateCommand(input, ctx);
  if (v.ok) throw new Error(`allowed ${String(input)} as ${v.command}`);
  return v.reason;
};

describe("the allowlist", () => {
  it("allows say, emote, look, examine, help and canonicalises them", () => {
    expect(ok("say Hello there!")).toBe("say Hello there!");
    expect(ok("'Hello")).toBe("say Hello");
    expect(ok(":waves")).toBe("emote waves");
    expect(ok("  emote   lights   the lamp  ")).toBe("emote lights the lamp");
    expect(ok("look")).toBe("look");
    expect(ok("l")).toBe("look");
    expect(ok("look around")).toBe("look");
    expect(ok("look at the Fountain.")).toBe("examine fountain");
    expect(ok("x noticeboard")).toBe("examine noticeboard");
    expect(ok("inspect old map")).toBe("examine old map");
    expect(ok("help")).toBe("help");
    expect(ok("?")).toBe("help");
  });

  it("allows moves only through the room's exits", () => {
    expect(ok("s")).toBe("go south");
    expect(ok("go East")).toBe("go east");
    expect(ok("walk garden")).toBe("go garden");
    expect(refused("n")).toMatch(/no exit "north"/u);
    expect(refused("go nowhere")).toMatch(/no exit/u);
    expect(refused("go south east")).toMatch(/one exit/u);
  });

  it("allows the room's own declared verbs with plain word arguments", () => {
    expect(ok("talk to warden")).toBe("talk to warden");
    expect(ok("choose 2")).toBe("choose 2");
    expect(ok("Read the noticeboard.")).toBe("read noticeboard");
    expect(refused("wish")).toMatch(/not on the allowlist/u); // declared by another room, not this one
    expect(refused("read <b>x</b>")).toMatch(/not a plain word/u);
    expect(refused("talk to a b c d e")).toMatch(/at most 4 words/u);
  });

  it("drops every other world verb, master-only or not", () => {
    for (const c of ["give lamp to ada", "drop lamp", "take coin", "home", "inventory", "i", "who", "@source", "@whoami", "put down lamp"]) {
      refused(c);
    }
  });

  it("is not tricked by synonyms the world maps onto take or drop, even if a room declares them", () => {
    expect(ctx.roomVerbs).toContain("get");
    expect(ctx.roomVerbs).toContain("pick");
    expect(refused("get coin")).toMatch(/allowlist/u); // the world reads get as take
    expect(refused("grab coin")).toMatch(/allowlist/u);
    expect(refused("pick up coin")).toMatch(/world's take/u);
    expect(ok("pick lock")).toBe("pick lock"); // the room's own pick
    // A room that declares a world verb does not put it on the allowlist.
    expect(ctx.roomVerbs).not.toContain("take");
    expect(ctx.roomVerbs).not.toContain("go");
  });

  it("refuses more than one command, garbage and non-strings", () => {
    expect(refused("say hi\ngive lamp to ada")).toBe("more than one line");
    expect(refused("say hi\u2028drop lamp")).toBe("more than one line");
    expect(refused("")).toBe("empty");
    expect(refused("   ")).toBe("empty");
    expect(refused(42)).toBe("not a string");
    expect(refused(null)).toBe("not a string");
    expect(refused("say " + "x".repeat(2000))).toBe("far too long");
    expect(refused("say")).toMatch(/needs words/u);
    expect(refused("... look")).toMatch(/allowlist/u);
  });

  it("keeps links and addresses out of what it says", () => {
    expect(refused("say send 1 GNOT to g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5 now")).toMatch(/address/u);
    expect(refused("say see https://example.com")).toMatch(/link/u);
    expect(refused("emote points at www.example.com")).toMatch(/link/u);
  });

  it("caps spoken text at the world's 140 bytes, at a word boundary", () => {
    const long = `say ${"lamplight ".repeat(30)}`;
    const v = validateCommand(long, ctx);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(byteLength(v.text)).toBeLessThanOrEqual(MAX_TEXT);
    expect(v.text.endsWith("...")).toBe(true);
    expect(v.text).not.toMatch(/lampl\.\.\.$/u);
    // Multi-byte text is never cut inside a character.
    const clipped = clipText("\u00e9".repeat(200));
    expect(byteLength(clipped)).toBeLessThanOrEqual(MAX_TEXT);
    expect(clipped).not.toContain("\ufffd");
  });

  it("strips controls, bidi overrides and invisible characters from spoken text", () => {
    expect(ok("say hello\u202e evil\u200b \u0007bell")).toBe("say hello evil bell");
  });

  it("a room without a listed handler answers no verbs of its own", () => {
    expect(roomVerbs(["talk", "read"], false)).toEqual([]);
    expect(roomVerbs(["Talk", "look", "@x", "read", "read"], true)).toEqual(["talk", "read"]);
  });

  it("lists the shapes it allows, for the prompt", () => {
    expect(allowedShapes(ctx)).toEqual(expect.arrayContaining(["say <words>", "go south", "go garden", "talk [words]", "help"]));
  });
});
