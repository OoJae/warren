// PKGPATH: gno.land/r/nym-warren001/zplayer

// The owner opens the study (absolute).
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
	world.SetOpen(cross(cur), "study", true)
}

// Gas:
// 1219628

// Storage:
// gno.land/r/nym-warren001/world/v1: 36
// gno.land/r/nym-warren001/zplayer: 0
