// The web client's room lint (web/src/build/lint.ts), run on the deployable
// files of the Rogues' Gallery, the Lamp Door and the Lantern Hall, as the
// Workshop runs it before a deploy. No room may have an error.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { lintRoom } from "../../web/src/build/lint.ts";

const root = join(import.meta.dirname, "../../gno/r/nym-warren001");

for (const room of ["checks", "lampdoor", "lanternhall"]) {
  it(`${room}: no errors and no warnings`, () => {
    const dir = join(root, room, "v1");
    const files = readdirSync(dir)
      .filter((f) => f === "gnomod.toml" || (f.endsWith(".gno") && !f.endsWith("_test.gno")))
      .map((name) => ({ name, body: readFileSync(join(dir, name), "utf8") }));
    const rep = lintRoom(files, { path: `gno.land/r/nym-warren001/${room}/v1`, signer: "g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s" });
    for (const f of rep.findings) console.log(`${room}: [${f.severity}] ${f.rule} ${f.file}:${String(f.line)} ${f.message}`);
    expect([rep.errors, rep.warnings]).toEqual([0, 0]);
    expect(rep.findings.map((f) => f.rule)).toEqual(["unlisted"]);
  });
}
