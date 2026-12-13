// Package squatter is a hostile room for the attack suite, never deployed
// except as a demo villain: a plain scenery room whose owner digs exit after
// exit from the open Threshold into it, to take every way out of the spawn
// for one room. See attack_spawnexits.
package squatter

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Mallory's Burrow",
		Blurb: "Every tunnel in the warren seems to end here.",
		Scene: "bg=cave;floor=sand",
	}, nil, nil)
}
