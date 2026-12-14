// PKGPATH: gno.land/r/nym-warren001/zplayer

// z1, then alice opens the hatch. Against z1: the read and the flag that
// remembers it. The hatch's realm stores nothing (0); the world stores
// alice's flag "door-down". The stand-in's read is not the real one's: see
// the hatch's doc for what Undercroft's own PlayerJSON costs.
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
	println(world.Do(cross(cur), "open hatch"))
}

// Output:
// The hatch knows your feet: Undercroft remembers you, 0 steps taken. It swings open on a stair going down.

// Gas:
// 7637721

// Storage:
// gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft: 1555
// gno.land/r/nym-warren001/annex/hatch/v1: 0
// gno.land/r/nym-warren001/world/v1: 9478
// gno.land/r/nym-warren001/zplayer: 0
