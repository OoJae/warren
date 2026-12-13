// PKGPATH: gno.land/r/nym-warren001/zplayer

// A Tip to the study by an account that never joined (absolute: no
// baseline is needed beyond the test helpers).
package zplayer

import (
	"chain"
	"testing"

	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // testutils.TestAddress("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

func main(cur realm) {
	sent := chain.Coins{{Denom: "ugnot", Amount: 1000000}}
	// A MsgCall's -send reaches the realm before the call runs.
	testing.IssueCoins(chain.PackageAddress("gno.land/r/nym-warren001/world/v1"), sent)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(sent)
	world.Tip(cross(cur), "study")
}

// Gas:
// 2161958

// Storage:
// gno.land/r/nym-warren001/world/v1: 36
// gno.land/r/nym-warren001/zplayer: 0
