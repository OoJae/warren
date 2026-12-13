// Package lab is a web e2e test room: a lever that changes the scene. It is
// owned by whoever deploys it, so it registers under gnodev's deploy key.
// Never deployed anywhere but a local test chain.
package lab

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(),
		Title: "E2E Lab",
		Blurb: "A test bench under a lantern. A lever juts from the wall beside a locked chest.",
		Scene: "bg=brick;floor=tile;prop=lever@2,0;prop=chest@4,3;light=lantern@7,0;prop=table@8,4;prop=gear@10,1",
		Verbs: "pull",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("pull", "lever") {
		return kit.Say("Clunk. The chest springs open.").Show("lever", "down").Show("chest", "open").Show("gear", "turning")
	}
	return kit.Unknown(ctx)
}
