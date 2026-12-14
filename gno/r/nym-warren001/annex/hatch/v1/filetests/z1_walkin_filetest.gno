// PKGPATH: gno.land/r/nym-warren001/zplayer

// The baseline for z2: the owner digs a way in and a stair down, and alice
// enters Undercroft (the stand-in), joins the Warren and walks in.
package zplayer

import (
	"testing"

	undercroft "gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft"
	_ "gno.land/r/nym-warren001/annex/hatch/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "hatch", "south")
	world.Dig(cross(cur), "hatch", "down", "threshold", "")
	testing.SetRealm(testing.NewUserRealm(alice))
	undercroft.Enter(cross(cur), "alice")
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	println("done")
}

// Output:
// done

// Gas:
// 4062412

// Storage:
// gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft: 1555
// gno.land/r/nym-warren001/annex/hatch/v1: 0
// gno.land/r/nym-warren001/world/v1: 8660
// gno.land/r/nym-warren001/zplayer: 0
