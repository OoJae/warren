import { describe, expect, it } from "vitest";
import { decodeJournal, decodeRooms } from "../src/world/decode.ts";
import { describeEntry, roomNames } from "../src/map/journal.ts";
import { fixtureJSON } from "./helpers.ts";

const W = "gno.land/r/nym-warren001/world/v1";

describe("the journal in words (design-web §5.8)", () => {
  const rooms = decodeRooms(fixtureJSON("rooms-1.json"));
  const names = roomNames(rooms, W);

  it("names rooms by their titles, the Threshold included", () => {
    expect(describeEntry({ h: 1, type: "Dig", attrs: { from: W, dir: "north", to: "gno.land/r/nym-warren001/rooms/commons/v1" } }, names))
      .toBe("a way was dug north from The Threshold to The Commons");
    expect(describeEntry({ h: 2, type: "Spawn", attrs: { room: W } }, names)).toBe("the spawn moved to The Threshold");
  });

  it("names an unlisted room by its slug, never its title", () => {
    expect(describeEntry({ h: 3, type: "Register", attrs: { room: "gno.land/r/nym-warren001/e2e/crash/v1", listed: "false" } }, names))
      .toBe("crash was registered (awaiting review)");
  });

  it("falls back to namespace and name for a room the directory does not know", () => {
    expect(describeEntry({ h: 4, type: "Transfer", attrs: { room: "gno.land/r/someone/den/v3" } }, names)).toBe("someone/den changed hands");
    expect(describeEntry({ h: 5, type: "Listed", attrs: { room: "gno.land/r/someone/den/v3", listed: "true" } })).toBe("someone/den was listed");
    // a stranger's room named like a launch room keeps its namespace
    expect(describeEntry({ h: 7, type: "Listed", attrs: { room: "gno.land/r/mallory/commons/v1", listed: "true" } })).toBe("mallory/commons was listed");
  });

  it("names a successor by its whole path", () => {
    expect(describeEntry({ h: 6, type: "Successor", attrs: { successor: "gno.land/r/nym-warren001/world/v2" } }, names))
      .toBe("nym-warren001/world/v2 became the world's successor");
  });

  it("describes every captured entry in plain words", () => {
    for (const e of decodeJournal(fixtureJSON("journal.json"))) {
      const s = describeEntry(e, names);
      expect(s.length).toBeGreaterThan(0);
      expect(s).not.toMatch(/[<>]/);
    }
  });
});
