// PKGPATH: gno.land/r/nym-warren001/zplayer

// z1, then alice opens the hatch. Against z1: the read and the flag that
// remembers it. The hatch's realm stores nothing (0); the world stores
// alice's flag "door-down". The placeholder's read is not a real world's:
// see the hatch's doc for what such a read cost against another team's
// world.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/annex/hatch/v1"
	elsewhere "gno.land/r/nym-warren001/fixtures/elsewhere/v1"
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
	elsewhere.Enter(cross(cur))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "open hatch"))
}

// Output:
// The hatch knows your feet: the outside world remembers you, 0 steps taken. It swings open on a stair going down.

// Gas:
// 9055490

// Storage:
// gno.land/r/nym-warren001/annex/hatch/v1: 0
// gno.land/r/nym-warren001/fixtures/elsewhere/v1: 1646
// gno.land/r/nym-warren001/world/v1: 9478
// gno.land/r/nym-warren001/zplayer: 0
