// Package latecomer is a test fixture, never deployed: an honest room with
// code that registers when asked rather than in init, so that a test can
// register it after a policy realm governs the world. It then waits,
// unlisted, for the stewards (stewards/v1) to read it and list it. Its
// handler stores nothing, which is what a review looks for.
package latecomer

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that must sign Register (the fixtures' owner).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// Register makes this realm a room owned by Owner.
func Register(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Lamplighter's Nook",
		Blurb: "A narrow nook lined with unlit lamps.",
		Scene: "bg=brick;floor=wood;light=lantern@2,0;light=l2:lantern.out@9,0;prop=table@5,4",
		Verbs: "light",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "light" {
		return kit.Say("You light a lamp. Warm light fills the nook.")
	}
	return kit.Unknown(ctx)
}
