// Belt and braces for the lint rules: fail if any source file (outside the
// generated scene files, which never see room text) mentions an HTML sink.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const skip = new Set(["src/scene/scene.ts", "src/scene/sprites_gen.ts"]);
const sinks = /\b(dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write(ln)?|createContextualFragment)\b/;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) yield p;
  }
}

const hits = [];
for (const dir of ["src", "e2e/support"]) {
  for (const f of files(join(root, dir))) {
    const rel = relative(root, f);
    if (skip.has(rel)) continue;
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (sinks.test(line) && !line.includes("no-html-sinks: allow")) hits.push(`${rel}:${String(i + 1)}: ${line.trim()}`);
    });
  }
}
if (hits.length > 0) {
  console.error("HTML sinks found (room and player text is hostile):\n" + hits.join("\n"));
  process.exit(1);
}
console.log("no HTML sinks");
