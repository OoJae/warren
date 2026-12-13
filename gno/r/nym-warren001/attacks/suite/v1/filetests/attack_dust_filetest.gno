// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (tip jar dust): any realm may issue coins of its own denominations
// to any address, so mallory fills the study's tip jar with 300 kinds of
// dust. A jar that paid out every coin would fail for good (the Claim
// event's amount would pass the chain's 4096-byte attribute limit) and the
// owner's tips would be stuck; the world pays out ugnot only, and the dust
// stays where it was sent.
package zplayer

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"

	duster "gno.land/r/nym-warren001/attacks/duster/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

// try runs f and returns what it panicked with, or "ok".
func try(f func()) string {
	switch v := revive(f).(type) {
	case nil:
		return "ok"
	case string:
		return v
	case error:
		return v.Error()
	}
	return "panic"
}

func main(cur realm) {
	worldAddr := chain.PackageAddress("gno.land/r/nym-warren001/world/v1")
	sent := chain.Coins{{Denom: "ugnot", Amount: 1000000}}
	testing.IssueCoins(worldAddr, sent)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(sent)
	world.Tip(cross(cur), "study")
	testing.SetOriginSend(nil)
	r := world.RoomJSON("study")
	i := strings.Index(r, `"jar":"`) + len(`"jar":"`)
	jar := address(r[i : i+40])

	testing.SetRealm(testing.NewUserRealm(mallory))
	duster.Dust(cross(cur), jar, 300)
	bank := banker.NewReadonlyBanker()
	println("kinds of coin in the jar:", len(bank.GetCoins(jar)))

	// An empty jar of ugnot is empty, whatever dust it holds.
	testing.SetRealm(testing.NewUserRealm(author))
	println("claim:", try(func() { world.ClaimTips(cross(cur), "study") }))
	println("author:", bank.GetCoins(author).String())
	println("kinds of coin left in the jar:", len(bank.GetCoins(jar)), "ugnot:", bank.GetCoin(jar, "ugnot"))
	println("again:", try(func() { world.ClaimTips(cross(cur), "study") }))
}

// Output:
// kinds of coin in the jar: 301
// claim: ok
// author: 1000000ugnot
// kinds of coin left in the jar: 300 ugnot: 0
// again: warren: the tip jar of study is empty
