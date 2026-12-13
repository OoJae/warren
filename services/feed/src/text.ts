// Players' words, made safe to show anywhere: chat lines, command text, room
// titles and item names all come from players and room authors. The world
// already cleans what it stores, but a watcher cannot rely on that: event
// attributes, transaction arguments and panic values reach it as sent.

/** Code point ranges that change how text reads without being seen: controls, zero-width, bidi, separators. */
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2069],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
];

const invisible = new RegExp(`[${INVISIBLE.map(([a, b]) => `\\u{${a.toString(16)}}-\\u{${b.toString(16)}}`).join("")}]`, "gu");

/**
 * One line of plain text: invisible and control characters (terminal
 * escapes among them) become spaces, runs of whitespace one space, and the
 * result is cut to `max` code points, ending in "..." when cut.
 */
export function plainText(s: string, max = 200): string {
  const t = s.replace(invisible, " ").replace(/\s+/gu, " ").trim();
  const cps = Array.from(t);
  if (cps.length <= max) return t;
  return `${cps.slice(0, Math.max(0, max - 3)).join("").trimEnd()}...`;
}
