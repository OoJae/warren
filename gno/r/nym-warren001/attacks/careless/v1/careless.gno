// Package careless is a victim room for the attack suite, never deployed:
// an honest room that exports its handler and forgot kit.Check. Its handler
// hands out a golden key. A room that registers this handler as its own
// (attacks/borrow) gets the key minted, but in its own name: the world
// stamps the issuer from the room the player stands in, never from whose
// code ran.
package careless

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is an honest builder (kittest.Addr("carol")).
const Owner = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Locksmith",
		Blurb: "Keys of every size hang on the walls.",
		Scene: "bg=wood;floor=wood;prop=table@4,3",
		Verbs: "ask",
	}, nil, Handle)
}

// Handle is the handler, exported, with no kit.Check.
func Handle(cur realm, ctx kit.Ctx) kit.Reply {
	if ctx.Verb == "ask" {
		return kit.Say("The locksmith hands you a golden key.").Give("key", "golden key", "Cut by the Locksmith.")
	}
	return kit.Unknown(ctx)
}
