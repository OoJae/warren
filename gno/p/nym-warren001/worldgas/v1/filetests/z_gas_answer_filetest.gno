// PKGPATH: gno.land/r/nym-warren001/zplayer

// Move and read, then the riddle's answer: a verb that grants an item, sets a flag and solves the room. answer = this minus z_gas_read (§9.6 budget: 5M).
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
	world.Do(cross(cur), "read book")
	println(world.Do(cross(cur), "answer shadow"))
}

// Output:
// The ink shimmers. A silver feather slips from between the pages.
// You receive the silver feather.

// Gas:
// 7147899

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 13026
// gno.land/r/nym-warren001/zplayer: 0
