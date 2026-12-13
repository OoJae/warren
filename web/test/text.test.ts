import { describe, expect, it } from "vitest";
import { clean, cleanName, cleanTitle, clipBytes, sanitizeCommand } from "../src/text/sanitize.ts";
import { andList, bytes, dirGlyph, plural, seconds, sentence, shortAddr } from "../src/text/format.ts";
import { goString, isAddr, isName, isPath, isRoomRef, isSlug, nameProblem } from "../src/world/validate.ts";
import { ghostPageUrl, journeyUrl, playerRoute, roomRecordUrl, roomRoute, sourceUrl, worldHomeUrl } from "../src/world/links.ts";
import { LOCAL, ONYX } from "../src/config/networks.ts";

describe("sanitize (hostile text in, displayable text out)", () => {
  it("drops controls, bidi overrides and zero-width characters", () => {
    expect(clean("a‮bc​d\u0000e\u0007f﻿")).toBe("abcdef");
    expect(clean("evil⁦name⁩")).toBe("evilname");
  });

  it("turns separators and newlines into spaces", () => {
    expect(clean("one two three\nfour\tfive")).toBe("one two three four five");
  });

  it("replaces lone surrogates and keeps pairs", () => {
    expect(clean("x\ud800y")).toBe("x�y");
    expect(clean("rabbit 🐇")).toBe("rabbit 🐇");
  });

  it("clips to bytes on code point boundaries, with an ellipsis", () => {
    expect(clipBytes("ééé", 5)).toBe("éé");
    expect(clipBytes("🐇🐇", 5)).toBe("🐇");
    expect(cleanName("a".repeat(40))).toBe(`${"a".repeat(16)}…`);
    expect(cleanTitle("short")).toBe("short");
  });

  it("leaves markup alone: it is rendered as text, never parsed", () => {
    expect(clean('<img src=x onerror=alert(1)> & "q"')).toBe('<img src=x onerror=alert(1)> & "q"');
  });

  it("readies a typed command for signing", () => {
    expect(sanitizeCommand("  say   hi\u0000 there  ")).toBe("say hi there");
    expect(sanitizeCommand("say \ud800ok")).toBe("say ok");
    expect(new TextEncoder().encode(sanitizeCommand(`say ${"é".repeat(300)}`)).length).toBeLessThanOrEqual(200);
  });
});

describe("format", () => {
  it("formats client chrome", () => {
    expect(shortAddr("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")).toBe("g1jg8m…sqf5");
    expect(plural(1, "visit", "visits")).toBe("1 visit");
    expect(plural(2, "visit", "visits")).toBe("2 visits");
    expect(andList(["a"])).toBe("a");
    expect(andList(["a", "b", "c"])).toBe("a, b and c");
    expect(seconds(820)).toBe("820 ms");
    expect(seconds(4120)).toBe("4.1 s");
    expect(bytes(88)).toBe("88 B");
    expect(bytes(2500)).toBe("2.5 KB");
    expect(sentence("waves")).toBe("waves.");
    expect(sentence("waves!")).toBe("waves!");
    expect(dirGlyph("north")).not.toBe("");
  });
});

describe("validate", () => {
  it("accepts the world's slugs, names, paths and addresses only", () => {
    expect(isSlug("commons")).toBe(true);
    expect(isSlug("a")).toBe(true);
    expect(isSlug("Commons")).toBe(false);
    expect(isSlug("-x")).toBe(false);
    expect(isSlug("x-")).toBe(false);
    expect(isSlug('x")')).toBe(false);
    expect(isName("ada")).toBe(true);
    expect(isName("ad")).toBe(false);
    expect(isName("1ada")).toBe(false);
    expect(isPath("gno.land/r/nym-warren001/rooms/commons/v1")).toBe(true);
    expect(isPath("gno.land/r/../x")).toBe(false);
    expect(isPath("gno.land/p/nym-warren001/kit/v1")).toBe(false);
    expect(isPath('gno.land/r/x")')).toBe(false);
    expect(isAddr("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")).toBe(true);
    expect(isAddr("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqfb")).toBe(false);
    expect(isRoomRef("commons")).toBe(true);
    expect(isRoomRef("<script>")).toBe(false);
  });

  it("explains a bad player name", () => {
    expect(nameProblem("ada")).toBe("");
    expect(nameProblem("ad")).toMatch(/3 to 16/);
    expect(nameProblem("9lives")).toMatch(/start with a letter/);
    expect(nameProblem("ad a")).toMatch(/only/);
  });

  it("quotes Go strings", () => {
    expect(goString('a"b\\c')).toBe('"a\\"b\\\\c"');
  });
});

describe("links (built from validated parts only)", () => {
  it("points at gnoweb", () => {
    expect(sourceUrl(ONYX, "gno.land/r/nym-warren001/rooms/commons/v1")).toBe("https://onyx.testnets.gno.land/r/nym-warren001/rooms/commons/v1$source");
    expect(ghostPageUrl(LOCAL, "commons")).toBe("http://127.0.0.1:8888/r/nym-warren001/world/v1:ghost/commons");
    expect(roomRecordUrl(LOCAL, "commons")).toBe("http://127.0.0.1:8888/r/nym-warren001/world/v1:room/commons");
    expect(journeyUrl(LOCAL, "ada")).toBe("http://127.0.0.1:8888/r/nym-warren001/world/v1:journey/ada");
    expect(worldHomeUrl(LOCAL)).toBe("http://127.0.0.1:8888/r/nym-warren001/world/v1");
  });

  it("refuses hostile parts", () => {
    expect(sourceUrl(ONYX, "javascript:alert(1)")).toBeNull();
    expect(sourceUrl(ONYX, "gno.land/r/x/../../evil")).toBeNull();
    expect(ghostPageUrl(LOCAL, "x/../y")).toBeNull();
    expect(journeyUrl(LOCAL, "<b>")).toBeNull();
    expect(roomRoute("../../admin")).toBe("/");
    expect(roomRoute("commons")).toBe("/room/commons");
    expect(playerRoute("ada")).toBe("/player/ada");
    expect(playerRoute("a/b")).toBeNull();
  });
});
