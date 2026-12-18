// PKGPATH: gno.land/r/nym-warren001/zplayer

// Base, then a move into a room with a describe func. move = this minus z_gas_base (§9.6 budget: 6M).
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // testutils.TestAddress("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Join(cross(cur), "author")
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(alice))
	out := world.Join(cross(cur), "alice")
	println(world.Do(cross(cur), "go east"))
	_ = out
}

// Gas:
// 4382009

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 10643
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// == Dusty Study ==
// A cramped study. Dust motes drift in a beam of light.
// A brass lever juts from the wall.
// Exits: west
