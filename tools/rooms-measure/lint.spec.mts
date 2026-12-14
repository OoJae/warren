// The web client's room lint (web/src/build/lint.ts), run on the deployable
// files of the Rogues' Gallery, the Lamp Door and the Lantern Hall, as the
// Workshop runs it before a deploy. No room may have an error. Then on the
// annex rooms, whose findings docs/annex.md lists ("Code check: …"), before
// a deploy and as a deployed room's panel runs it.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { lintRoom } from "../../web/src/build/lint.ts";

const root = join(import.meta.dirname, "../../gno/r/nym-warren001");
const owner = "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s";

function files(dir: string): { name: string; body: string }[] {
  return readdirSync(dir)
    .filter((f) => f === "gnomod.toml" || (f.endsWith(".gno") && !f.endsWith("_test.gno")))
    .map((name) => ({ name, body: readFileSync(join(dir, name), "utf8") }));
}

for (const room of ["checks", "lampdoor", "lanternhall"]) {
  it(`${room}: no errors and no warnings`, () => {
    const rep = lintRoom(files(join(root, room, "v1")), { path: `gno.land/r/nym-warren001/${room}/v1`, signer: owner });
    for (const f of rep.findings) console.log(`${room}: [${f.severity}] ${f.rule} ${f.file}:${String(f.line)} ${f.message}`);
    expect([rep.errors, rep.warnings]).toEqual([0, 0]);
    expect(rep.findings.map((f) => f.rule)).toEqual(["unlisted"]);
  });
}

// The mural's paint writes one byte of an array init fills: 0 bytes, so no
// visitor-pays. The alcoves and the strongbox write strings of one length,
// which the lint cannot tell from strings that grow.
const annex: Record<string, string[]> = {
  mural: ["owner-can-change@mural.gno:143"],
  alcoves: ["visitor-pays@alcoves.gno:135", "owner-can-change@alcoves.gno:233"],
  bounty: ["visitor-pays@bounty.gno:196"],
  hatch: [],
};
for (const [room, want] of Object.entries(annex)) {
  it(`annex ${room}: ${want.length === 0 ? "nothing found" : want.join(", ")}`, () => {
    const path = `gno.land/r/nym-warren001/annex/${room}/v1`;
    for (const rep of [lintRoom(files(join(root, "annex", room, "v1")), { path, signer: owner }), lintRoom(files(join(root, "annex", room, "v1")), { path, deployed: true })]) {
      expect([rep.errors, rep.warnings]).toEqual([want.length, 0]);
      expect(rep.findings.filter((f) => f.severity !== "note").map((f) => `${f.rule}@${f.file}:${String(f.line)}`)).toEqual(want);
    }
  });
}
