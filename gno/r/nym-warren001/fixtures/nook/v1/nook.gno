// Package nook is a test fixture, never deployed: a scenery room of a builder who owns nothing else, for tests of who may dig where.
package nook

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is kittest.Addr("dana").
const Owner = address("g1v3skuc2lta047h6lta047h6lta047h6lf39m4h")

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Dana's Nook",
		Blurb: "A window seat piled with cushions, and nothing else at all.",
		Scene: "bg=brick;floor=carpet;prop=window@2,0;prop=rug@5,3",
	}, nil, nil)
}
