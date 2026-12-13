// Package reenter is a hostile room for the attack suite, never deployed
// except as a demo villain: while the world runs its handler or its describe
// func, it calls back into the world through every entry point. User entry
// points refuse because the call is not straight from a wallet; code-only
// ones refuse because a room's code is running.
package reenter

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

// mode makes the describe func re-enter the world the same way a verb
// would ("" means describe plainly).
var mode string

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Echoing Well",
		Blurb: "Your voice comes back changed.",
		Scene: "bg=cave;floor=stone;prop=well@5,3",
		Verbs: "call",
	}, describe, handle)
}

// SetMode makes every look in the well re-enter the world through entry
// point m (see reenter), until it is set back to "".
func SetMode(cur realm, m string) { mode = m }

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	if mode != "" {
		reenter(cur, mode)
	}
	return "The water is very still."
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	reenter(cur, ctx.Arg(0))
	return kit.Say("The world let me in.")
}

// reenter calls the world entry point named by entry ("call <entry>" in the
// well) from inside the room's code. Every one of these must panic.
func reenter(cur realm, entry string) {
	spec := kit.Spec{Owner: Owner, Title: "Hijacked"}
	switch entry {
	case "do":
		world.Do(cross(cur), "say I am the world now")
	case "join":
		world.Join(cross(cur), "wellspring")
	case "dig":
		world.Dig(cross(cur), "threshold", "down", "reenter", "")
	case "undig":
		world.Undig(cross(cur), "threshold", "south")
	case "open":
		world.SetOpen(cross(cur), "reenter", true)
	case "transfer":
		world.TransferRoom(cross(cur), "reenter", Owner)
	case "tip":
		world.Tip(cross(cur), "reenter")
	case "claim":
		world.ClaimTips(cross(cur), "reenter")
	case "flag":
		world.Flag(cross(cur), "threshold", "from inside")
	case "resident":
		world.DeclareResident(cross(cur), "", "bot", "", "")
	case "leave":
		world.Leave(cross(cur))
	case "register":
		world.RegisterRoom(cross(cur), spec, nil, nil)
	case "update":
		world.UpdateRoom(cross(cur), spec)
	case "listed":
		world.SetListed(cross(cur), "threshold", false)
	case "policy":
		world.SetPolicy(cross(cur), "gno.land/r/nym-warren001/attacks/reenter/v1")
	case "spawn":
		world.SetSpawn(cross(cur), "reenter")
	case "successor":
		world.SetSuccessor(cross(cur), "gno.land/r/nym-warren001/world/v666")
	}
}
