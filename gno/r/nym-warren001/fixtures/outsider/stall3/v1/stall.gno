// Package stall3 is a test fixture, never deployed: a stand-in for a room
// that a builder outside the Warren's namespace deployed, at a path outside
// gno.land/r/nym-warren001 (gno test finds it by the module path in its
// gnomod.toml, whatever folder it is in). It hands out a token, so that
// the Keystone Vault's later seals can be tested.
package stall3

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the builder: kittest.Addr("outsider").
const Owner = address("g1da6hgumfv3jhyh6lta047h6lta047h6l688d2z")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Stall 3",
		Blurb: "Another builder's stall. A bowl of tokens sits on the counter.",
		Verbs: "take",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("take", "token") {
		return kit.Say("You take a token from the bowl.").Give("token", "token 3", "")
	}
	return kit.Unknown(ctx)
}
