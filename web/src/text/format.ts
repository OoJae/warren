// Small formatters for client chrome. Inputs here are validated values or numbers.

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/** "ada, bob and cy" */
export function andList(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1] ?? ""}`;
}

/** 4.1 s, 820 ms */
export function seconds(ms: number): string {
  return ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** 1.2 KB, 88 B */
export function bytes(n: number): string {
  return Math.abs(n) < 1000 ? `${String(n)} B` : `${(n / 1000).toFixed(1)} KB`;
}

/** The world's sentence(): a full stop unless the text already ends one. */
export function sentence(s: string): string {
  if (s === "") return s;
  return /[.!?"')]$/.test(s) ? s : `${s}.`;
}

/** Compass words get arrows, everything else a door. */
export function dirGlyph(dir: string): string {
  switch (dir) {
    case "north": return "↑";
    case "south": return "↓";
    case "east": return "→";
    case "west": return "←";
    case "northeast": return "↗";
    case "northwest": return "↖";
    case "southeast": return "↘";
    case "southwest": return "↙";
    case "up": return "⇡";
    case "down": return "⇣";
    default: return "◇";
  }
}
