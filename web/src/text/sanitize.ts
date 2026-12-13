// Hostile text in, displayable text out (docs/design-web.md §3.12). Mirrors
// the world's fixup: line and paragraph separators become spaces; controls,
// bidi controls and zero-width characters are dropped. React renders the
// result as text; nothing here makes it safe for any HTML sink (there are none).

// Controls are exactly what this strips.
// eslint-disable-next-line no-control-regex
const DROP = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const SEPARATORS = /[\u2028\u2029\t\n\r]/g;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const enc = new TextEncoder();

/** Cut s to at most maxBytes of UTF-8, on a code point boundary. */
export function clipBytes(s: string, maxBytes: number): string {
  if (s.length * 3 <= maxBytes || enc.encode(s).length <= maxBytes) return s;
  let out = "", n = 0;
  for (const ch of s) {
    const b = enc.encode(ch).length;
    if (n + b > maxBytes) break;
    out += ch;
    n += b;
  }
  return out;
}

/** Clean chain text for display; clip to maxBytes (with an ellipsis when cut). */
export function clean(s: string, maxBytes = 280): string {
  const t = s.replace(LONE_SURROGATE, "\ufffd").replace(SEPARATORS, " ").replace(DROP, "");
  const c = clipBytes(t, maxBytes);
  return c.length < t.length ? c + "\u2026" : c;
}

export const cleanName = (s: string): string => clean(s, 16);
export const cleanTitle = (s: string): string => clean(s, 48);
export const cleanLine = (s: string): string => clean(s, 280);
export const cleanNote = (s: string): string => clean(s, 140);
export const cleanBlurb = (s: string): string => clean(s, 600);

/**
 * A typed command, ready to sign (§3.8 step 1): lone surrogates (which the
 * signer cannot encode) and C0/C1 controls removed, trimmed, capped at the
 * grammar's 200 bytes.
 */
export function sanitizeCommand(s: string): string {
  return clipBytes(
    s.replace(LONE_SURROGATE, "").replace(CONTROLS, " ").replace(/\s+/g, " ").trim(),
    200,
  ).trim();
}
