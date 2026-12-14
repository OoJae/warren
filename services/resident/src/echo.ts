// The echo guard. A resident labelled [AI] must not become a loudspeaker
// for whatever someone else typed: what players say (and what rooms narrate
// about them) is its input, never its output. Before a command is signed,
// its words are compared with the room's untrusted text; the command is
// dropped if it repeats
//
//   - a run of ECHO_RUN or more words in a row from someone else's line,
//   - a long word (ECHO_LONG_WORD letters or more) only someone else used, or
//   - ECHO_LETTERS or more letters and digits in a row from someone else's
//     line, with spaces, punctuation and case ignored (so "free-gnot-here",
//     "free gnot here" and "FreeGnotHere" are the same run),
//
// unless those same words are also the resident's own: the room's title and
// description, the exits, verbs and map (what "the room actually says"), the
// names of the players present, and the scripted brain's fixed phrases.
// Words are split at every character that is not a letter or a digit, after
// the cleaning a spoken line gets and Unicode NFKC folding.
//
// So the most of a player's line the resident can repeat is two words in a
// row, each under ten letters, and under twenty letters in a row in all.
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

/** The repeated words if `text` echoes someone else's line, else null. */
export function echoOf(text: string, src: EchoSources): string | null {
  const ws = wordsOf(text);
  if (ws.length === 0) return null;
  const theirs = src.untrusted.map(wordsOf);
  const ours = src.trusted.map(wordsOf);
  const theirGrams = new Set(theirs.flatMap((w) => grams(w, ECHO_RUN)));
  const ourGrams = new Set(ours.flatMap((w) => grams(w, ECHO_RUN)));
  for (const g of grams(ws, ECHO_RUN)) {
    if (theirGrams.has(g) && !ourGrams.has(g)) return g;
  }
  const theirWords = new Set(theirs.flat());
  const ourWords = new Set([...ours.flat(), ...src.names.flatMap(wordsOf)]);
  for (const w of ws) {
    if (w.length >= ECHO_LONG_WORD && theirWords.has(w) && !ourWords.has(w)) return w;
  }
  // Letters in a row, whatever separates them: a run of the reply that is in
  // someone else's line and inside none of the resident's own texts.
  const mine = ws.join("");
  if (mine.length < ECHO_LETTERS) return null;
  const theirRuns = theirs.map((w) => w.join("")).filter((s) => s.length >= ECHO_LETTERS);
  if (theirRuns.length === 0) return null;
  const ourRuns = [...ours, ...src.names.map(wordsOf)].map((w) => w.join("")).filter((s) => s.length >= ECHO_LETTERS);
  for (let i = 0; i + ECHO_LETTERS <= mine.length; i++) {
    const run = mine.slice(i, i + ECHO_LETTERS);
    if (theirRuns.some((t) => t.includes(run)) && !ourRuns.some((o) => o.includes(run))) return run;
  }
  return null;
}
