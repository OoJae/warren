// For builders (docs/design-web.md §1.3): what a room is, how it is reviewed,
// where to read real rooms' code, and the Workshop, where a scene is sketched.

import type { ReactNode } from "react";
import { network } from "../config/networks.ts";
import { sourceUrl, worldHomeUrl } from "../world/links.ts";
import { useDirectory, useWorld } from "../world/queries.ts";
import { cleanTitle } from "../text/sanitize.ts";
import { Panel } from "../ui/Frame.tsx";
import { Copy } from "../ui/Copy.tsx";
import { Workshop } from "./Workshop.tsx";

const SAMPLE = `package lantern

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur), // you: the account that signs the addpkg
		Title: "The Lantern Room",
		Blurb: "A single lantern hangs from a chain. Pull it, if you dare.",
		Scene: "bg=brick;floor=wood;light=lantern@6,2;prop=chest@3,4",
		Verbs: "pull",
	}, nil, handle)
}

// gno test loads packages with no signer, and the world refuses an empty
// owner, so under test the room is yours by address.
func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return "g1..." // your own address
}

// handle answers whatever the world does not: it runs in the player's
// transaction, under this realm's own authority, and the VM confines it.
// Say is what the player sees; Echo is what the others in the room hear.
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("pull", "lantern") {
		r := kit.Say("The lantern swings; the chest creaks open.").
			Echo(ctx.Name+" pulls the lantern. The chest creaks open.").
			Show("chest", "open")
		if ctx.HasFlag("spark") { // one spark per player
			return r
		}
		return r.Then("A lantern spark drops into your hand.").
			Give("light", "lantern spark", "Warm in the hand.").
			Set("spark", "1").
			Solve()
	}
	return kit.Unknown(ctx)
}`;

/** The deploy command for a room like the sample (step 2): simulate first, then send. */
export function deployCommand(): string {
  return `gnokey maketx addpkg -pkgpath gno.land/r/YOUR_NAMESPACE/lantern -pkgdir . -gas-wanted 100000000 -gas-fee 100000ugnot -max-deposit 5000000ugnot -broadcast -chainid ${network.chainId} -remote ${network.rpcUrl} YOUR_KEY`;
}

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
      <div className="frame code-frame">
        <pre className="code"><code>{SAMPLE}</code></pre>
      </div>
      <div className="cols">
        <Panel title="How it goes" id="how">
          <ol className="steps">
            <li>Write a realm like the one above (scenery rooms need no handler at all).</li>
            <li>
              Deploy it with your key: you become its owner. Add <code>-simulate only</code> first to see its real gas
              and deposit (a small room stores some 10 to 20 KB: 1 to 2 GNOT of deposit, at 100 ugnot a byte).
              <div className="deploy-cmd">
                <pre className="code"><code>{deployCommand()}</code></pre>
                <Copy text={deployCommand()} label="the deploy command" />
              </div>
            </li>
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
      <Workshop />
    </div>
  );
}
