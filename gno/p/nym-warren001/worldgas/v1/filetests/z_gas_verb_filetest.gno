// PKGPATH: gno.land/r/nym-warren001/zplayer

// Move, then a room verb that changes the scene state. verb = this minus z_gas_move (§9.6 budget: 5M).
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
	world.Do(cross(cur), "go east")
	println(world.Do(cross(cur), "pull lever"))
	_ = out
}

// Gas:
// 6579826

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 11100
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// Click. Somewhere below you, a trapdoor falls open.
