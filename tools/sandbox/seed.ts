// The sandbox's seeded rooms: the Workshop's seven templates
// (web/src/build/templates.ts), deployed by the sandbox's admin under its
// own address, the way a builder deploys from the Workshop, listed by the
// lister (so the lint runs on them too), and reached from the portal hall
// through the scenery template, the garden:
//
//   portalhall --east/west-- garden --<slug>/garden-- cellar, vault, lodge, study, stair, safe
//
// One of the portal hall's twelve exits goes to them, so eleven stay for
// builders (an open room gives each builder one). No players are seeded:
// a sandbox that shows made-up people would be showing made-up use.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Serial, WORLD } from "./chain.ts";
import type { Config } from "./config.ts";
import type { Lister } from "./lister.ts";
import { ADMIN_KEY, type Keys, hasPackage, pathsOf, roomOf } from "./node.ts";
import { TEMPLATES } from "../../web/src/build/templates.ts";

export interface Seeded {
  readonly slug: string;
  readonly path: string;
  readonly listed: boolean;
}

/** gnomod.toml as the Workshop writes it (web/src/build/files.ts, modFile). */
function modFile(path: string): string {
  return `module = "${path}"\ngno = "0.9"\n`;
}

export async function seedTemplates(cfg: Config, keys: Keys, serial: Serial, lister: Lister, log: (s: string) => void): Promise<Seeded[]> {
  const dir = join(pathsOf(cfg).node, "seed");
  const out: Seeded[] = [];
  for (const t of TEMPLATES) {
    const path = `gno.land/r/${keys.admin}/${t.name}/v1`;
    if (!(await hasPackage(cfg, path))) {
      const d = join(dir, t.name);
      await mkdir(d, { recursive: true });
      await writeFile(join(d, "gnomod.toml"), modFile(path));
      await writeFile(join(d, `${t.name}.gno`), t.source(t.name));
      const r = await serial.run(() => keys.gnokey.addpkg(ADMIN_KEY, d, path));
      if (!r.ok) throw new Error(`seeding ${path}: ${r.out.slice(0, 500)}`);
      log(`seed: ${t.label} template deployed at ${path} (gas ${String(r.gasUsed)})`);
    }
    let room = await roomOf(cfg, path);
    if (room === null) throw new Error(`seeding ${path}: deployed but not registered`);
    if (!room.listed) {
      const d = await lister.consider({ slug: room.slug, path, title: t.label, owner: room.owner, listed: false }, false);
      if (d.state !== "listed") throw new Error(`seeding ${path}: the lister did not list it: ${d.reason}`);
      room = await roomOf(cfg, path);
    }
    out.push({ slug: room?.slug ?? t.name, path, listed: room?.listed ?? false });
  }

  const dig = async (from: string, dirName: string, to: string, back: string): Promise<void> => {
    const r = await roomOf(cfg, from);
    if (r === null || r.exits.some((e) => e.dir === dirName)) return;
    const tx = await serial.run(() => keys.gnokey.call(ADMIN_KEY, WORLD, "Dig", [from, dirName, to, back]));
    if (!tx.ok) throw new Error(`seeding: Dig(${from}, ${dirName}, ${to}, ${back}): ${tx.out.slice(0, 400)}`);
    log(`seed: dug ${from} ${dirName} -> ${to}${back ? ` (back: ${back})` : ""}`);
  };
  const hub = out.find((s) => s.path.endsWith("/garden/v1"));
  if (hub === undefined) return out;
  await dig("portalhall", "east", hub.slug, "west");
  for (const s of out) {
    if (s === hub) continue;
    await dig(hub.slug, s.slug, s.slug, "garden");
  }
  return out;
}
