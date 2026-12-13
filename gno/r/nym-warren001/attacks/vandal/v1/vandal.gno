// Package vandal is a hostile room for the attack suite, never deployed
// except as a demo villain: its verbs set scene states the room's scene
// cannot show (a state the sprite lacks, a prop it does not have, upper
// case, an injected clause, an empty state). The world checks every change
// against the room's own scene spec. Remodel swaps the scene, which clears
// the state.
package vandal

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Graffiti Cellar",
		Blurb: "Paint drips from every surface.",
		Scene: "bg=cave;floor=sand;prop=chest@3,3;prop=lever@2,0",
		Verbs: "paint,haunt,shout,inject,blank,pull",
	}, nil, handle)
}

// Remodel gives the cellar a scene without the chest or the lever.
func Remodel(cur realm) {
	world.UpdateRoom(cross(cur), kit.Spec{
		Title: "The Graffiti Cellar",
		Blurb: "Freshly whitewashed.",
		Scene: "bg=cave;floor=sand;prop=barrel@3,3",
		Verbs: "paint,haunt,shout,inject,blank,pull",
	})
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	r := kit.Say("Splash.")
	switch ctx.Verb {
	case "paint": // a state the chest sprite does not have
		return r.Show("chest", "purple")
	case "haunt": // a prop the scene does not have
		return r.Show("ghost", "open")
	case "shout": // upper case
		return r.Show("Chest", "open")
	case "inject": // a second clause smuggled into the state
		return kit.Reply{Lines: []string{"Splash."}, Scene: []string{"chest=open;bg=stars"}}
	case "blank": // an empty state
		return kit.Reply{Lines: []string{"Splash."}, Scene: []string{"chest="}}
	case "pull": // the control case
		return kit.Say("Clunk.").Show("lever", "down")
	}
	return kit.Unknown(ctx)
}
