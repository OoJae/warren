// PKGPATH: gno.land/r/nym-warren001/zplayer

// Move, then reading the study's riddle. read = this minus z_gas_move.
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
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "go east")
	println(world.Do(cross(cur), "read book"))
}

// Output:
// The open book reads: "I follow you all day but vanish at noon. What am I?"

// Gas:
// 5226855

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 10643
// gno.land/r/nym-warren001/zplayer: 0
