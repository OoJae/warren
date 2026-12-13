// A line that looks like a wallet secret is never echoed, remembered or sent
// (docs/design-web.md §5.3). Everything typed as a command goes on the chain,
// where it is public forever, and rooms ask for things: "say your words to
// the oracle". A twelve-word run of BIP-39 words, or 64 hex characters (a
// raw private key), stops at the prompt.

import { wordlist } from "@scure/bip39/wordlists/english.js";

const WORDS: ReadonlySet<string> = new Set(wordlist);

/** The shortest recovery phrase a wallet makes. */
const PHRASE_WORDS = 12;
const HEX_KEY = /(?:^|[^0-9a-f])(?:0x)?[0-9a-f]{64}(?:$|[^0-9a-f])/i;

/** The longest run of consecutive BIP-39 words in `line` (any case, any punctuation between). */
export function phraseRun(line: string): number {
  let best = 0, run = 0;
  for (const w of line.toLowerCase().split(/[^a-z]+/)) {
    if (w === "") continue;
    run = WORDS.has(w) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

/** Why `line` must not be sent, or null when it may go. */
export function secretProblem(line: string): string | null {
  if (phraseRun(line) >= PHRASE_WORDS) {
    return "That looks like a recovery phrase, so Warren did not send it or keep it. Everything typed here is public forever: never type your words into a game.";
  }
  if (HEX_KEY.test(line)) {
    return "That looks like a private key, so Warren did not send it or keep it. Everything typed here is public forever: never type a key into a game.";
  }
  return null;
}
