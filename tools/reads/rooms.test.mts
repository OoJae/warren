// The Workshop's room lint (web/src/build/lint.ts) on this folder's rooms,
// as it would run before a deploy. Vitest runs it, because the lint's
// imports read Vite's import.meta.env:
//
//   npx vitest run --root tools/reads
//
// Every finding is printed; a room passes with no errors.

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { lintRoom } from "../../web/src/build/lint.ts";

const gno = join(import.meta.dirname, "..", "..", "gno");
const signer = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"; // the launch key
const rooms = ["r/nym-warren001/rooms/registry/v1", "r/nym-warren001/fixtures/lookalike/v1"];

test.each(rooms)("the room lint passes %s", async (dir) => {
  const names = (await readdir(join(gno, dir))).filter((n) => n.endsWith(".gno") || n === "gnomod.toml").sort();
  const files = await Promise.all(names.map(async (name) => ({ name, body: await readFile(join(gno, dir, name), "utf8") })));
  const report = lintRoom(files, { path: `gno.land/${dir}`, signer });
  for (const f of report.findings) console.log(`${dir}: ${f.severity} ${f.rule} ${f.file}:${String(f.line)} ${f.message}`);
  expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
  expect(report.spec?.title).toBeTruthy();
});
