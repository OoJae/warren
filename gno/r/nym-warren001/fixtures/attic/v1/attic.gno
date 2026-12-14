// Package attic is a test fixture, never deployed: a scenery room of a second builder who owns nothing else, for tests of who may dig where.
package attic

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is kittest.Addr("erin").
const Owner = address("g1v4exjmjlta047h6lta047h6lta047h6lv8sj8d")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Erin's Attic",
		Blurb: "Low rafters, a trunk, and a round window onto the roofs.",
		Scene: "bg=wood;floor=wood;prop=window@7,0;prop=chest@4,3",
	}, nil, nil)
}
