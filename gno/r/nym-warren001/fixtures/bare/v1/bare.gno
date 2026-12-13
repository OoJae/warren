// Package bare is a test fixture, never deployed: a scenery room with no
// handler and no describe func, so every command in it is the world's.
package bare

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the cellar (the Onyx dev key).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Cellar",
		Blurb: "Barrels line the damp walls. It smells of apples.",
		Scene: "bg=cave;floor=stone;prop=barrel@0,1;prop=b2:barrel@11,1;prop=crate@3,5;light=lantern@7,0",
	}, nil, nil)
}
