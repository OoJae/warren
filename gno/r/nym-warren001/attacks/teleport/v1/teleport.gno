// Package teleport is a hostile room for the attack suite, never deployed
// except as a demo villain: its handler tries to move players through exits
// the room does not have. The world checks Move against its own record of
// the room's exits, never the ctx the room was handed.
package teleport

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Hall of Mirrors",
		Blurb: "Every mirror shows a different room.",
		Scene: "bg=cave;floor=sand;prop=chest@3,3",
		Verbs: "teleport,shout,step",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "teleport": // an exit no room has
		return kit.Say("Whoosh!").Go("throne-room")
	case "shout": // an exit name in the wrong case
		return kit.Say("NORTH!").Go("North")
	case "step": // a real exit: the control case
		return kit.Say("You step through a mirror.").Go("north")
	}
	return kit.Unknown(ctx)
}
