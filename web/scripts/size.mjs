// Bundle budgets (docs/design-web.md §8): the first paint must stay small.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const dist = new URL("../dist/", import.meta.url).pathname;
const html = readFileSync(join(dist, "index.html"), "utf8");
const initial = [...html.matchAll(/<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="\/?([^"]+\.js)"/g)].map((m) => m[1]);

const kb = (n) => (n / 1024).toFixed(1);
let js = 0;
for (const f of new Set(initial)) js += gzipSync(readFileSync(join(dist, f))).length;

// The game loads Departure Mono alone; the brand's pages (src/marketing) add a display and a body face (docs/brand.md).
const BRAND_FONTS = ["IMFellEnglish-Roman.woff2", "IMFellEnglish-Italic.woff2", "AtkinsonHyperlegibleNext-Variable.woff2"];
let fonts = 0;
let brandFonts = 0;
for (const f of readdirSync(join(dist, "fonts"))) {
  if (!f.endsWith(".woff2")) continue;
  const n = readFileSync(join(dist, "fonts", f)).length;
  if (BRAND_FONTS.includes(f)) brandFonts += n;
  else fonts += n;
}

const css = readdirSync(join(dist, "assets"))
  .filter((f) => f.endsWith(".css"))
  .reduce((n, f) => n + gzipSync(readFileSync(join(dist, "assets", f))).length, 0);

// The play chunk (src/play/engine.ts and the signer under it) loads only when someone starts to play (§3.2).
const lazy = readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js") && !initial.includes(`assets/${f}`));
const play = lazy.filter((f) => f.startsWith("engine-")).reduce((n, f) => n + gzipSync(readFileSync(join(dist, "assets", f))).length, 0);
if (play === 0) {
  console.log("OVER play chunk: not found (did src/play/engine.ts stop being lazy?)");
  process.exit(1);
}

// The front page: the brand's chunk and the dig's renderer, both lazy (src/marketing, src/landing/voxel).
const landing = lazy.filter((f) => f.startsWith("Marketing-") || f.startsWith("renderer-")).reduce((n, f) => n + gzipSync(readFileSync(join(dist, "assets", f))).length, 0);
if (landing === 0) {
  console.log("OVER landing chunk: not found (did src/marketing/Marketing.tsx stop being lazy?)");
  process.exit(1);
}

const budgets = [
  ["initial JS (gzip)", js, 160 * 1024],
  ["play chunk, signer included (gzip)", play, 130 * 1024],
  ["CSS (gzip)", css, 24 * 1024],
  ["landing chunks, renderer included (gzip)", landing, 45 * 1024],
  ["fonts (the game's)", fonts, 40 * 1024],
  ["fonts (the brand's pages)", brandFonts, 110 * 1024],
];
let bad = false;
for (const [name, size, max] of budgets) {
  const ok = size <= max;
  bad ||= !ok;
  console.log(`${ok ? "ok  " : "OVER"} ${name}: ${kb(size)} KB / ${kb(max)} KB`);
}
if (bad) process.exit(1);
