// Players' words on their way into a Discord channel: no pings, no links, no
// markup, one line, capped.

import { describe, expect, it } from "vitest";
import { DISCORD_MAX, discordPayload, escapeDiscord } from "../src/discord.ts";
import type { Notice } from "../src/notice.ts";

const ZWSP = String.fromCodePoint(0x200b);
const ch = (...cps: number[]): string => String.fromCodePoint(...cps);

describe("escapeDiscord", () => {
  it("breaks every mention: @everyone, @here, users, roles, channels, timestamps", () => {
    expect(escapeDiscord("@everyone")).toBe(`@${ZWSP}everyone`);
    expect(escapeDiscord("hi @here")).toBe(`hi @${ZWSP}here`);
    expect(escapeDiscord("<@123456789>")).toBe(`\\<@${ZWSP}123456789\\>`);
    expect(escapeDiscord("<@&42>")).toBe(`\\<@${ZWSP}&42\\>`);
    expect(escapeDiscord("<#42> <t:1700000000:R>")).toBe("\\<\\#42\\> \\<t\\:1700000000\\:R\\>");
    // a zero-width space the player put there becomes a plain space; ours follows the "@"
    expect(escapeDiscord(`@${ZWSP}${ZWSP}everyone`)).toBe(`@${ZWSP} everyone`);
  });

  it("breaks masked links and bare URLs", () => {
    expect(escapeDiscord("[claim](https://evil.example)")).toBe(`\\[claim\\]\\(https\\:${ZWSP}//evil\\.example\\)`);
    expect(escapeDiscord("go to http://x.io/a?b")).toBe(`go to http\\:${ZWSP}//x\\.io/a?b`);
    expect(escapeDiscord("discord.gg/abc")).toBe("discord\\.gg/abc");
    // the escaped text holds no "://" and no unescaped "](" for Discord to read as a link
    const e = escapeDiscord("[a](javascript://x) <https://y.z>");
    expect(e).not.toMatch(/:\/\//);
    expect(e).not.toMatch(/[^\\]\]\(/);
  });

  it("escapes markup so text cannot bold, spoil, quote, head, code or list", () => {
    expect(escapeDiscord("**bold** __u__ ~~s~~ ||spoiler|| `code`")).toBe(
      "\\*\\*bold\\*\\* \\_\\_u\\_\\_ \\~\\~s\\~\\~ \\|\\|spoiler\\|\\| \\`code\\`",
    );
    expect(escapeDiscord("# big")).toBe("\\# big");
    expect(escapeDiscord("> quote")).toBe("\\> quote");
    expect(escapeDiscord("-# small")).toBe("\\-\\# small");
    expect(escapeDiscord("a\\*b")).toBe("a\\\\\\*b");
  });

  it("keeps one line: no line breaks, controls, zero-width or bidi characters", () => {
    expect(escapeDiscord("line one\n\n# @everyone fake second message")).toBe(`line one \\# @${ZWSP}everyone fake second message`);
    expect(escapeDiscord(`a${ch(0x2028)}b${ch(0x2029)}c\r\td`)).toBe("a b c d");
    expect(escapeDiscord(`evil${ch(0x202e)}gnp${ch(0x202c)}${ch(0x2066)}x${ch(0x2069)}`)).toBe("evil gnp x");
    expect(escapeDiscord(`a${ch(0x1b)}[31mred${ch(0x7)}`)).toBe("a \\[31mred");
    expect(escapeDiscord(`z${ch(0x200d)}w${ch(0xfeff)}j${ch(0x2060)}`)).toBe("z w j");
  });

  it("caps each piece of text, by characters, before escaping", () => {
    expect(escapeDiscord("x".repeat(500), 10)).toBe("xxxxxxx\\.\\.\\.");
    const smile = ch(0x1f642);
    expect(escapeDiscord(smile.repeat(50), 5)).toBe(`${smile.repeat(2)}\\.\\.\\.`);
    expect(escapeDiscord("   ")).toBe("");
  });
});

const notice = (over: Partial<Notice> = {}): Notice => ({
  id: "h#0",
  type: "Say",
  subscription: "s",
  headline: "Someone spoke",
  parts: [{ u: "@everyone", max: 32 }, { t: " said in " }, { u: "library", max: 64 }, { t: ': "' }, { u: "[x](https://e.v) **now**", max: 300 }, { t: '"' }],
  attrs: {},
  room: null,
  height: 197,
  tx: "urEaxSXF",
  caller: "g1x",
  url: "http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library",
  ...over,
});

describe("discordPayload", () => {
  it("allows no mentions and suppresses embeds, whatever the text", () => {
    const p = discordPayload(notice(), "Warren\n@everyone");
    expect(p.allowed_mentions).toEqual({ parse: [] });
    expect(p.flags).toBe(4);
    expect(p.username).toBe("Warren @everyone");
    expect(p.content).toBe(
      [
        "**Someone spoke**",
        `@${ZWSP}everyone said in library: "\\[x\\]\\(https\\:${ZWSP}//e\\.v\\) \\*\\*now\\*\\*"`,
        "-# height 197, tx urEaxSXF - <http://127.0.0.1:8888/r/nym-warren001/world/v1:room/library>",
      ].join("\n"),
    );
    expect(discordPayload(notice({ url: null })).content.endsWith("\n-# height 197, tx urEaxSXF")).toBe(true);
    expect("username" in discordPayload(notice())).toBe(false);
  });

  it("stays under Discord's 2000 characters, without splitting a character", () => {
    const many = Array.from({ length: 40 }, () => ({ u: ".".repeat(300), max: 300 }));
    const p = discordPayload(notice({ parts: many }));
    expect(p.content.length).toBe(DISCORD_MAX);
    expect(p.content.endsWith("...")).toBe(true);
    const smile = ch(0x1f642);
    const odd = discordPayload(notice({ headline: "x", parts: Array.from({ length: 20 }, () => ({ u: smile.repeat(300), max: 300 })) }));
    expect(odd.content.length).toBeLessThanOrEqual(DISCORD_MAX);
    expect(() => encodeURIComponent(odd.content)).not.toThrow(); // no lone surrogate
  });
});
