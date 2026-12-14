// What the server checks in a command before it simulates it. The world
// decides what a command does; this only refuses, before anything is
// signed, what an agent's session should never send:
//
//   - more than one line, or more than the 200 bytes the world reads;
//   - give and drop (and the synonyms the world's grammar maps to them):
//     they move what the player holds, the world refuses them from a
//     session key anyway, and an agent talked into one would hand items to
//     whoever asked;
//   - speech carrying a link or an account address, or control and bidi
//     characters, or more than the 140 bytes the world keeps of it.
//
// Everything else (walking, looking, taking, the room's own verbs, the
// quest) is sent to the world's simulation, which has the last word.

/** grammar.MaxRaw: the world reads at most this many bytes of a command. */
export const MAX_RAW = 200;
/** grammar's maxText: what one say or emote can carry. */
export const MAX_TEXT = 140;

const enc = new TextEncoder();
export const byteLength = (s: string): number => enc.encode(s).length;

// A tm2 address (bech32, "g1" and 38 more) anywhere in spoken text.
const ADDRESS = /\bg1[02-9ac-hj-np-z]{38}\b/iu;
const LINK = /:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|land|dev|xyz|app|gg|me|co)\b/iu;
// eslint-disable-next-line no-control-regex -- finding controls is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2028\u2029\u2060-\u2069\ufeff]/u;

export type Verdict =
  | { readonly ok: true; readonly command: string; readonly verb: string; readonly speech: boolean }
  | { readonly ok: false; readonly reason: string };

const no = (reason: string): Verdict => ({ ok: false, reason });

// grammar's norm: a word with its trailing . , ! ? ; : cut off, in lower case.
const norm = (w: string): string => w.replace(/[.,!?;:]+$/u, "").toLowerCase();

/**
 * The verb as the world's grammar reads it (grammar.Parse and firstWord):
 * "say"/"emote" for the ' " and : forms, otherwise the first word that is
 * more than punctuation, so "... drop chart" is a drop, as it is to the world.
 */
export function verbOf(line: string): { verb: string; rest: string } {
  const first = line[0];
  if (first === "'" || first === '"') return { verb: "say", rest: line.slice(1) };
  if (first === ":") return { verb: "emote", rest: line.slice(1) };
  let s = line;
  for (;;) {
    const m = /^\s*(\S+)([\s\S]*)$/u.exec(s);
    if (m === null) return { verb: "", rest: "" };
    const w = m[1] ?? "";
    s = m[2] ?? "";
    const v = norm(w);
    if (v !== "") return { verb: v, rest: s };
    if (w.includes("?")) return { verb: "?", rest: s };
  }
}

/** Check one command an agent wants to send. */
export function checkCommand(input: unknown): Verdict {
  if (typeof input !== "string") return no("a command is a string");
  const line = input.trim();
  if (line === "") return no("the command is empty");
  if (/[\r\n]/u.test(line)) return no("one command at a time: no line breaks");
  if (byteLength(line) > MAX_RAW) return no(`the world reads at most ${MAX_RAW} bytes of a command`);
  const { verb, rest } = verbOf(line);
  const next = norm(rest.trim().split(/\s+/u)[0] ?? "");
  if (verb === "give" || verb === "drop" || (verb === "put" && next === "down")) {
    return no(`"${verb}" moves what the player holds; the world allows it only from the main key, and this server never sends it`);
  }
  if (CONTROL.test(line)) return no("the command carries control or bidi characters");
  const speech = verb === "say" || verb === "emote";
  if (speech) {
    const words = rest.trim();
    if (words === "") return no(`${verb} needs words`);
    if (byteLength(words) > MAX_TEXT) return no(`the world keeps at most ${MAX_TEXT} bytes of what is said`);
    if (ADDRESS.test(words)) return no("spoken text may not carry an account address");
    if (LINK.test(words)) return no("spoken text may not carry a link");
  }
  return { ok: true, command: line, verb, speech };
}
