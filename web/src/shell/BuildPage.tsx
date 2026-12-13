// For builders (docs/design-web.md §1.3): what a room is, the Workshop where
// one is written, checked and deployed, how rooms are reviewed, and where to
// read real rooms' code. Loaded on its own (App.tsx): the Workshop's lint and
// templates stay out of the first load.

import type { ReactNode } from "react";
import { network } from "../config/networks.ts";
import { sourceUrl, worldHomeUrl } from "../world/links.ts";
import { useDirectory, useWorld } from "../world/queries.ts";
import { cleanTitle } from "../text/sanitize.ts";
import { Panel } from "../ui/Frame.tsx";
import { Workshop } from "./Workshop.tsx";

export function BuildPage(): ReactNode {
  const dir = useDirectory().data ?? [];
  const world = useWorld().data;
  const launch = dir.filter((r) => r.path.includes("/rooms/") && r.listed);
  return (
    <div className="page page-narrow build">
      <h1 className="page-title">Build a room</h1>
      <p className="lede">
        Every room in the Warren is a realm someone deployed. It registers with the world from its <code>init</code>,
        draws itself from a short scene spec, and answers players&apos; commands with its own code. The world calls a
        stranger&apos;s code on every command, and the chain confines it: a room can only change itself, never you or
        another room.
      </p>
      <Workshop />
      <div className="cols">
        <Panel title="How it goes" id="how">
          <ol className="steps">
            <li>A room is a realm with one file: it registers with the world from <code>init</code>, and a handler answers what the world does not (scenery rooms need none).</li>
            <li>Deploy it with your key, from the Workshop or with gnokey: you become its owner, and its storage deposit is yours.</li>
            <li>Rooms with code wait unlisted until whoever governs the Warren has read them: their code runs in visitors&apos; transactions.</li>
            <li>Once listed, dig a way in: <code>Dig(from, dir, to, back)</code> from a room you own, or one door each from an open room like the Portal Hall.</li>
          </ol>
        </Panel>
        <Panel title="Read real rooms" id="real">
          <ul className="links">
            {launch.length === 0 ? <li className="muted">The launch rooms appear here once they are listed.</li> : null}
            {launch.map((r) => {
              const u = sourceUrl(network, r.path);
              return u ? <li key={r.path}><a href={u} target="_blank" rel="noopener noreferrer">{cleanTitle(r.title)} ↗</a></li> : null;
            })}
            <li><a href={worldHomeUrl(network)} target="_blank" rel="noopener noreferrer">The world on gnoweb: Build a room ↗</a></li>
            {world ? <li><a href={sourceUrl(network, world.path) ?? "#"} target="_blank" rel="noopener noreferrer">The world realm&apos;s code ↗</a></li> : null}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
