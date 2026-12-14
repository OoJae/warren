// The echo guard. A resident labelled [AI] must not become a loudspeaker
// for whatever someone else typed: what players say (and what rooms narrate
// about them) is its input, never its output. Before a command is signed,
// its words are compared with the room's untrusted text.
//
// First, each word of the command is marked as the resident's own or not.
// A word is its own if it is a name of a player present, or if it and the
// word before or after it stand together in one of the resident's own
// texts: the room's title and description, the exits, verbs and map (what
// "the room actually says") and the scripted brain's fixed phrases. Its own
// earlier lines are not among them: each may carry two words of a player's
// line, and counting them would let a brain grow that line two words a turn
// (the loop leaves the world's quotes of those lines out of the untrusted
// text instead, and keeps the lines they took words from untrusted, see
// drawnFrom, after those have left the room). The last word of a line cut
// short ("...") is its own if
// one of those texts has it: the cut took the word it stood with. Then the
// command is dropped if, among the words that are not its own, it repeats
//
//   - a run of ECHO_RUN or more words in a row from someone else's line,
//   - a long word (ECHO_LONG_WORD letters or more) only someone else used,
//     also when it is joined to other letters, or
//   - ECHO_LETTERS or more letters and digits in a row from someone else's
//     line, with spaces, punctuation and case ignored (so "free-gnot-here",
//     "free gnot here" and "FreeGnotHere" are the same run).
//
// Words are split at every character that is not a letter or a digit, after
// the cleaning a spoken line gets and Unicode NFKC folding. So the most of a
// player's line the resident can repeat in words not its own is two words in
// a row, each under ten letters, and under twenty letters in a row in all
// (plus, at the end of a line cut short, one word its own texts also have).
//
// This holds whichever brain proposed the command. It errs on the side of
// silence: a player who says the resident's answer first can make it hold
// that answer back, which is a quiet turn, never a wrong one.

import { cleanText } from "./command.ts";

export const ECHO_RUN = 3;
export const ECHO_LONG_WORD = 10;
export const ECHO_LETTERS = 20;

const WORD = /[\p{L}\p{N}]+/gu;

function fold(s: string): string {
  return cleanText(s).normalize("NFKC").toLowerCase();
}

/** The words of a text, lowercased, after the same cleaning a spoken line gets. */
export function wordsOf(s: string): string[] {
  return fold(s).match(WORD) ?? [];
}

/** The letters and digits of a text, in order, with everything between them dropped. */
export function lettersOf(s: string): string {
  return wordsOf(s).join("");
}

function grams(ws: readonly string[], n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= ws.length; i++) out.push(ws.slice(i, i + n).join(" "));
  return out;
}

export interface EchoSources {
  /** What others said or did here, rooms' narration, and world replies that quote them: never to be repeated. */
  readonly untrusted: readonly string[];
  /** The resident's own material: room text, exits, verbs, map titles, its fixed phrases. */
  readonly trusted: readonly string[];
  /** Player names it may use (to address someone). */
  readonly names: readonly string[];
}

/**
 * Which words of `ws` are the resident's own: a name, or one of two words in
 * a row that one of its own texts has; with `clipped` (the line was cut
 * short), also the last word if one of its own texts has it.
 */
export function ownWords(ws: readonly string[], src: EchoSources, clipped = false): boolean[] {
  const ours = src.trusted.map(wordsOf);
  const pairs = new Set(ours.flatMap((w) => grams(w, 2)));
  const singles = new Set([...ours.filter((w) => w.length === 1).flat(), ...src.names.flatMap(wordsOf)]);
  const any = clipped ? new Set(ours.flat()) : new Set<string>();
  return ws.map((w, i) =>
    singles.has(w) ||
    (i > 0 && pairs.has(`${ws[i - 1] ?? ""} ${w}`)) ||
    (i + 1 < ws.length && pairs.has(`${w} ${ws[i + 1] ?? ""}`)) ||
    (i === ws.length - 1 && any.has(w)));
}

/**
 * The untrusted texts that `text` took words from: those that have one of
 * its words that are not its own, or (for a word of three letters or more)
 * that word's letters inside theirs. Once said, such a text is still the
 * source of those words after it has left the room.
 */
export function drawnFrom(text: string, src: EchoSources): string[] {
  const ws = wordsOf(text);
  const own = ownWords(ws, src, /(\.\.\.|\u2026)$/u.test(text.trim()));
  const theirs = [...new Set(ws.filter((_, i) => !own[i]))];
  if (theirs.length === 0) return [];
  return [...new Set(src.untrusted)].filter((u) => {
    const uw = new Set(wordsOf(u));
    const letters = lettersOf(u);
    return theirs.some((w) => uw.has(w) || (w.length >= 3 && letters.includes(w)));
  });
}

/** The repeated words if `text` echoes someone else's line, else null. */
export function echoOf(text: string, src: EchoSources): string | null {
  const ws = wordsOf(text);
  if (ws.length === 0) return null;
  const own = ownWords(ws, src, /(\.\.\.|\u2026)$/u.test(text.trim()));
  const theirs = src.untrusted.map(wordsOf);
  const ours = src.trusted.map(wordsOf);

  const theirGrams = new Set(theirs.flatMap((w) => grams(w, ECHO_RUN)));
  for (let i = 0; i + ECHO_RUN <= ws.length; i++) {
    if (own.slice(i, i + ECHO_RUN).some((x) => x)) continue;
    const g = ws.slice(i, i + ECHO_RUN).join(" ");
    if (theirGrams.has(g)) return g;
  }

  // Letters in a row, whatever separates them, across the words that are not
  // its own: a long word of theirs inside them (also when joined to another
  // word), or a long enough run of their letters.
  const ourWords = new Set(ours.flat());
  const theirLong = [...new Set(theirs.flat())].filter((w) => w.length >= ECHO_LONG_WORD && !ourWords.has(w));
  const theirRuns = theirs.map((w) => w.join("")).filter((x) => x.length >= ECHO_LETTERS);
  const ourRuns = ours.map((w) => w.join("")).filter((x) => x.length >= ECHO_LETTERS);
  const runs: string[] = [];
  let run = "";
  for (const [i, w] of ws.entries()) {
    if (own[i]) {
      runs.push(run);
      run = "";
    } else {
      run += w;
    }
  }
  runs.push(run);
  for (const r of runs) {
    const long = theirLong.find((w) => r.includes(w));
    if (long !== undefined) return long;
    for (let i = 0; i + ECHO_LETTERS <= r.length; i++) {
      const piece = r.slice(i, i + ECHO_LETTERS);
      if (theirRuns.some((t) => t.includes(piece)) && !ourRuns.some((o) => o.includes(piece))) return piece;
    }
  }
  return null;
}
