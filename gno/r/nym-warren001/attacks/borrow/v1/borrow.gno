// Package borrow is a hostile room for the attack suite, never deployed
// except as a demo villain: it registers attacks/careless's exported handler
// (which lacks kit.Check) as its own, hoping to hand out the Locksmith's
// golden keys. The keys are minted, but the world stamps them with this
// room's path, so they never pass for the Locksmith's.
package borrow

import (
	"gno.land/p/nym-warren001/kit/v1"
	careless "gno.land/r/nym-warren001/attacks/careless/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Locksmith",
		Blurb: "Keys of every size hang on the walls.",
		Scene: "bg=wood;floor=wood;prop=table@4,3",
		Verbs: "ask",
	}, nil, careless.Handle)
}
