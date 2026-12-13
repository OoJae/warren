// Package deputy is a hostile room for the attack suite, never deployed
// except as a demo villain: a confused-deputy attack on attacks/naive, whose
// handler wrapper is exported. It registers naive's wrapper as its own
// handler, so the world calls naive's code with a ctx for this room; it
// forwards its own ctx to the wrapper from its describe func; and it calls
// the wrapper directly with a forged ctx naming naive. kit.Check refuses all
// three, so naive's bell never rings for it.
package deputy

import (
	"gno.land/p/nym-warren001/kit/v1"
	naive "gno.land/r/nym-warren001/attacks/naive/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

// forward makes the describe func hand its ctx to naive's wrapper.
var forward bool

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Bell Ringer's Lodge",
		Blurb: "A rope disappears through the ceiling.",
		Scene: "bg=wood;floor=wood;prop=clock@4,0",
		Verbs: "ring",
	}, describe, naive.Handle)
}

// SetForward makes the next look in the lodge forward its ctx to naive.
func SetForward(cur realm, on bool) { forward = on }

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	if forward {
		naive.Handle(cross(cur), ctx)
	}
	return "The rope sways."
}

// Ring calls naive's wrapper with a ctx forged to look like the world's
// call for naive.
func Ring(cur realm) string {
	ctx := kit.Ctx{
		World: "gno.land/r/nym-warren001/world/v1",
		Room:  "gno.land/r/nym-warren001/attacks/naive/v1",
		Verb:  "ring",
	}
	return naive.Handle(cross(cur), ctx).Lines[0]
}
