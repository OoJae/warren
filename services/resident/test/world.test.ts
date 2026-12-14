import { describe, expect, it } from "vitest";

import { parsePlayer, parseRoom, parseWorld, worldReader } from "../src/chain/world.ts";
import { addressee, isQuestion, names, ownStreak, routesFrom } from "../src/observe.ts";
import { MASTER, SESSION_KEY, WORLD, fakeRpc, playerJson, roomJson } from "./helpers.ts";

/** A qeval answer as the node writes it: ("<go-quoted string>" string). */
const gnoString = (s: string): Uint8Array => new TextEncoder().encode(`(${JSON.stringify(s)} string)\n`);

describe("parsing the world's reads", () => {
  it("reads a room, cleaning and capping everything players wrote", () => {
    const r = parseRoom(roomJson({
      title: "The \u202eCommons\u0007",
      blurb: "x".repeat(500),
      verbs: ["talk", "Bad Verb", "drink", 7],
      exits: [{ dir: "south", to: WORLD, slug: "threshold" }, { dir: "", to: "x", slug: "y" }, { dir: "east", to: "https://evil.example", slug: "../../etc" }],
      here: [{ name: "wick", agent: true }, { name: "<script>", agent: false }, { name: "ada", agent: "yes" }],
      log: [
        { h: 9, name: "ada", kind: "say", text: "hi\nthere", agent: false },
        { h: 10, name: "", kind: "echo", text: "The fountain sings.", by: "ada" },
        { h: 11, name: "eve", kind: "whisper", text: "x" },
      ],
    }));
    expect(r).not.toBeNull();
    expect(r?.title).toBe("The Commons");
    expect(r?.blurb.length).toBeLessThanOrEqual(400);
    expect(r?.verbs).toEqual(["talk", "drink"]);
    expect(r?.exits).toEqual([{ dir: "south", slug: "threshold", path: WORLD }, { dir: "east", slug: "", path: "" }]);
    expect(r?.here).toEqual([{ name: "wick", agent: true }, { name: "ada", agent: false }]);
    expect(r?.log).toEqual([
      { h: 9, name: "ada", kind: "say", text: "hi there", agent: false, by: "" },
      { h: 10, name: "", kind: "echo", text: "The fountain sings.", agent: false, by: "ada" },
    ]);
    expect(parseRoom(JSON.stringify({ slug: "Not A Slug" }))).toBeNull();
    expect(parseRoom("[]")).toBeNull();
  });

  it("reads a player and its resident declaration", () => {
    const p = parsePlayer(playerJson());
    expect(p).toMatchObject({ name: "wick", address: MASTER, slug: "commons", resident: { kind: "scripted", model: "none (scripted rules)", session: SESSION_KEY.address } });
    expect(parsePlayer(playerJson({ resident: null }))?.resident).toBeNull();
    expect(parsePlayer(playerJson({ resident: { session: "not-an-address" } }))?.resident?.session).toBe("");
    expect(parseWorld(JSON.stringify({ path: WORLD, successor: "", rooms: 10, players: 6, height: 180 }))).toMatchObject({ rooms: 10, height: 180 });
  });

  it("asks the node through vm/qeval with plain, quoted arguments only", async () => {
    const asked: string[] = [];
    const rpc = fakeRpc({
      abciQuery: (path, data) => {
        expect(path).toBe("vm/qeval");
        const q = new TextDecoder().decode(data);
        asked.push(q);
        if (q.endsWith("PlayerJSON(\"nobody\")")) return Promise.resolve({ data: gnoString("null"), height: 1 });
        if (q.includes("PlayerJSON")) return Promise.resolve({ data: gnoString(playerJson()), height: 1 });
        return Promise.resolve({ data: gnoString(roomJson()), height: 1 });
      },
    });
    const reader = worldReader(rpc, WORLD);
    expect((await reader.player(MASTER))?.name).toBe("wick");
    expect(await reader.player("nobody")).toBeNull();
    expect((await reader.room("commons"))?.title).toBe("The Commons");
    expect(asked).toEqual([`${WORLD}.PlayerJSON("${MASTER}")`, `${WORLD}.PlayerJSON("nobody")`, `${WORLD}.RoomJSON("commons")`]);
    await expect(reader.player('x"); panic("')).rejects.toThrow(/plain name/u);
  });
});

describe("reading the room", () => {
  it("knows a question, and when it is named", () => {
    expect(isQuestion("where is the library?", "wick")).toBe(true);
    expect(isQuestion("hint please", "wick")).toBe(true);
    expect(isQuestion("Wick, the fountain", "wick")).toBe(true);
    expect(isQuestion("nice fountain", "wick")).toBe(false);
    expect(names("hello wickham", "wick")).toBe(false);
    expect(names("hey @wick!", "wick")).toBe(true);
  });

  it("knows a line put to someone by name", () => {
    expect(addressee("bob, where is the library?")).toBe("bob");
    expect(addressee("@Bob where now?")).toBe("bob");
    expect(addressee("Bob: any hint?")).toBe("bob");
    expect(addressee("where is the library?")).toBeNull();
    expect(addressee("so, where now?")).toBeNull(); // too short for a name
    expect(addressee("@bo hi")).toBeNull();
  });

  it("counts its own lines in a row, ignoring the room's narration", () => {
    const e = (name: string, kind: "say" | "emote" | "echo") => ({ h: 1, name, kind, text: "", agent: false, by: "" });
    expect(ownStreak([e("ada", "say"), e("wick", "say"), e("", "echo"), e("wick", "emote")], "wick")).toBe(2);
    expect(ownStreak([e("wick", "say"), e("ada", "say")], "wick")).toBe(0);
  });

  it("finds the shortest walk to every room in the travelogue, around closed ways", () => {
    const note = (slug: string, exits: [string, string][]) => ({
      slug, title: slug.toUpperCase(), path: "", blurb: "", exits: exits.map(([dir, to]) => ({ dir, slug: to })), verbs: [],
      firstVisit: "", lastVisit: "", visits: 1, lit: true, notes: [],
    });
    const rooms = {
      a: note("a", [["east", "b"], ["south", "c"]]),
      b: note("b", [["south", "d"]]),
      c: note("c", [["east", "d"]]),
      d: note("d", []),
    };
    expect(routesFrom("a", rooms)).toEqual([
      { slug: "b", title: "B", steps: ["east"] },
      { slug: "c", title: "C", steps: ["south"] },
      { slug: "d", title: "D", steps: ["east", "south"] },
    ]);
    expect(routesFrom("a", rooms, ["b south"]).find((r) => r.slug === "d")?.steps).toEqual(["south", "east"]);
  });
});
