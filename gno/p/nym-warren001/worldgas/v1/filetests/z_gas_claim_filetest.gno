// PKGPATH: gno.land/r/nym-warren001/zplayer

// A Tip, then the owner claims it. claim = this minus z_gas_tip.
package zplayer

import (
	"chain"
	"chain/banker"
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
	testing.SetOriginSend(nil)
	testing.SetRealm(testing.NewUserRealm(author))
	world.ClaimTips(cross(cur), "study")
	println(banker.NewReadonlyBanker().GetCoins(author).String())
}

// Gas:
// 2639425

// Storage:
// gno.land/r/nym-warren001/world/v1: 36
// gno.land/r/nym-warren001/zplayer: 0

// Output:
// 1000000ugnot
