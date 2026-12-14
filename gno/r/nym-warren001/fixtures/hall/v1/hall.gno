// Package hall is a test fixture, never deployed: a stand-in for the
// Portal Hall, with its title and owner but no code, so that the wings'
// tests can dig from a hall without importing rooms/portalhall. A test that
// imports a launch room initializes it for every later package in the same
// gno test run, and the Portal Hall's own tests expect to deploy it
// themselves.
package hall

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner owns the hall, as the Portal Hall's testOwner does under gno test.
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Portal Hall",
		Blurb: "A stand-in for the Portal Hall: a tall hall open to the stars, its walls ringed with portals.",
		Scene: "bg=stars;floor=tile;prop=portal@2,0;prop=signpost@5,3",
	}, nil, nil)
}
