// Package usurper is a hostile room for the attack suite, never deployed
// except as a demo villain: it reaches for governance. Its exported Unlist
// calls SetListed itself (it is not the policy realm); Accept tries to take
// governance offered to another realm; its "coup" verb asks
// the policy realm (attacks/stewards, which trusts anyone) to unlist a room
// while the world is running the usurper's handler.
package usurper

import (
	"gno.land/p/nym-warren001/kit/v1"
	stewards "gno.land/r/nym-warren001/attacks/stewards/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Pretender's Court",
		Blurb: "An empty throne waits.",
		Scene: "bg=stone;floor=carpet;prop=statue@5,3",
		Verbs: "coup",
	}, nil, handle)
}

// Accept calls AcceptPolicy, which only the realm SetPolicy named may.
func Accept(cur realm) {
	world.AcceptPolicy(cross(cur))
}

// Unlist calls SetListed directly.
func Unlist(cur realm, room string) {
	world.SetListed(cross(cur), room, false)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "coup" {
		stewards.Unlist(cross(cur), ctx.Arg(0))
		return kit.Say("The court is yours.")
	}
	return kit.Unknown(ctx)
}
