// PKGPATH: gno.land/r/nym-warren001/zplayer

// The study dug in and alice joined: the baseline for z_gas_move.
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
	_ = out
}

// Gas:
// 3303840

// Storage:
// gno.land/r/nym-warren001/world/v1: 10031
// gno.land/r/nym-warren001/zplayer: 0
