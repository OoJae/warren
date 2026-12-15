// PKGPATH: gno.land/r/nym-warren001/zplayer

// What the hatch refuses: going down while it is shut, and opening it for
// an address the outside world has no record of, which reads again each
// time.
// Nothing is stored for a refusal: the hatch's realm stores 0 bytes and the
// world only what the dig and the join store.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/annex/hatch/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory")
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "hatch", "south")
	world.Dig(cross(cur), "hatch", "down", "threshold", "")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Join(cross(cur), "mallory")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "d"))
	println(world.Do(cross(cur), "open hatch"))
	println(world.Do(cross(cur), "open hatch"))
	println(world.Do(cross(cur), "go down"))
}

// Output:
// The hatch is shut. Words are cut round its rim: read them.
// The hatch will not move. The outside world has no record of this address. Enter it from this address, then come back.
// The hatch will not move. The outside world has no record of this address. Enter it from this address, then come back.
// The hatch is shut. Words are cut round its rim: read them.

// Storage:
// gno.land/r/nym-warren001/annex/hatch/v1: 0
// gno.land/r/nym-warren001/fixtures/elsewhere/v1: 0
// gno.land/r/nym-warren001/world/v1: 8666
// gno.land/r/nym-warren001/zplayer: 0
