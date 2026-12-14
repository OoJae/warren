// PKGPATH: gno.land/r/nym-warren001/zplayer

// The owner offers the study to alice (TransferRoom, absolute); it becomes
// hers when she accepts (AcceptRoom), which this does not measure.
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
	world.TransferRoom(cross(cur), "study", alice)
}

// Gas:
// 1251496

// Storage:
// gno.land/r/nym-warren001/world/v1: 100
// gno.land/r/nym-warren001/zplayer: 0
