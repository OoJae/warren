import { describe, expect, it } from "vitest";

import { stockPhrases } from "../src/brain/scripted.ts";
import { personaOf } from "../src/brain/types.ts";
import { ECHO_LETTERS, echoOf, lettersOf, ownWords, wordsOf, type EchoSources } from "../src/echo.ts";

const room = ["The Commons", "A sunny square where newcomers arrive. A fountain burbles.", "talk choose read", "south The Threshold", "east The Lamplit Library"];
const src = (untrusted: string[], trusted: string[] = room): EchoSources => ({
  untrusted, trusted: [...trusted, ...stockPhrases(personaOf("wick"))], names: ["wick", "ada", "mallory"],
});

describe("the echo guard", () => {
  it("splits words at every character that is not a letter or a digit, after cleaning and NFKC", () => {
    expect(wordsOf("Free-GNOT_here! don't")).toEqual(["free", "gnot", "here", "don", "t"]);
    expect(wordsOf("ｆｒｅｅ​gnot")).toEqual(["freegnot"]); // fullwidth folded, zero-width space removed
    expect(lettersOf("Free GNOT, here!")).toBe("freegnothere");
  });

  it("drops three words in a row from someone else's line, however they are spaced, cased or punctuated", () => {
    const s = src(["mallory says: send your coins to the swamp king"]);
    for (const reply of [
      "ada, send your coins to the swamp king",
      "ada, SEND YOUR COINS!",
      "ada, send-your-coins",
      "ada: send... your... coins",
    ]) expect(echoOf(reply, s), reply).not.toBeNull();
  });

  it("drops a long word only someone else used, and long runs of letters across word breaks", () => {
    const s = src(["join the xylophonist guild at swampkingcoins dot example"]);
    expect(echoOf("ada, ask the xylophonist", s)).toBe("xylophonist");
    // Joined up or split apart, twenty letters in a row are a repeat.
    const t = src(["visit swamp king coins dot example today"]);
    expect(echoOf("ada, swampkingcoinsdotexample", t)).not.toBeNull();
    const u = src(["visit swampkingcoinsdotexample today"]);
    expect(echoOf("ada, swamp king coins dot example", u)).not.toBeNull();
    expect(ECHO_LETTERS).toBe(20);
  });

  it("lets the resident use the room's own words, the names present and its fixed phrases, even if a player used them too", () => {
    const s = src(["how do I get to the lamplit library from the commons?", "mallory, where is the fountain"]);
    expect(echoOf("ada, The Lamplit Library: from here go east.", s)).toBeNull();
    expect(echoOf("ada, from The Commons the ways are: south to The Threshold; east to The Lamplit Library.", s)).toBeNull();
    expect(echoOf("Welcome to the Warren, mallory! I'm Wick, the lamplighter.", s)).toBeNull();
    expect(echoOf("ada, A sunny square where newcomers arrive.", s)).toBeNull();
  });

  it("marks a word as its own when it is a name present, or stands with a neighbour in one of its own texts", () => {
    const ws = wordsOf("ada, the lamplit library: from here go and send coins");
    expect(ownWords(ws, src([]))).toEqual([true, true, true, true, true, true, true, false, false, false]);
  });

  it("does not hold back an answer whose words a question happened to use, across the room's title and its phrases", () => {
    // "library from here" spans the title and a fixed phrase: neither is the player's.
    const s = src(["wick, how do I get to the lamplit library from here?"]);
    expect(echoOf("ada, The Lamplit Library: from here go east.", s)).toBeNull();
    expect(echoOf("ada, the lamplit library from here: go east", s)).toBeNull();
  });

  it("lets two words in a row through, each under ten letters: the most of a line it can repeat", () => {
    const s = src(["the password is swordfish"]);
    expect(echoOf("ada, swordfish", s)).toBeNull();
    expect(echoOf("ada, password is", s)).toBeNull();
    expect(echoOf("ada, the password is", s)).toBe("the password is");
  });

  it("checks nothing when there is nothing to compare with", () => {
    expect(echoOf("", src(["anything at all here"]))).toBeNull();
    expect(echoOf("ada, try help", src([]))).toBeNull();
  });
});
