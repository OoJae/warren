// PKGPATH: gno.land/r/nym-warren001/zplayer

// Review probe (REVIEW.md, check 1): the world calls a room's handler with
// cross(cur), so the room runs as itself and sees the world only as
// cur.Previous(). That value is not current in the room: it can mint no
// banker and no sub-identity, and the room's own banker cannot send from
// the world's address. The world's coins and the jar's stay where they are.
package zplayer

import (
	"chain"
	"chain/banker"
	"testing"

	"gno.land/p/nt/ufmt/v0"

	_ "gno.land/r/nym-warren001/probes/borrowed/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory")
)

func try(f func()) string {
	revived := revive(f)
	switch v := revived.(type) {
	case nil:
		return "ok"
	case string:
		return v
	case error:
		return v.Error()
	}
	return ufmt.Sprintf("panic: %v", revived)
}

func main(cur realm) {
	worldAddr := chain.PackageAddress("gno.land/r/nym-warren001/world/v1")
	jar := chain.DerivePkgSubAddr("gno.land/r/nym-warren001/world/v1", "tips/threshold")
	bank := banker.NewReadonlyBanker()
	testing.IssueCoins(worldAddr, chain.Coins{{Denom: "ugnot", Amount: 1000005}})
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1000000}})
	world.Tip(cross(cur), "threshold")
	testing.SetOriginSend(nil)
	println("world:", bank.GetCoin(worldAddr, "ugnot"), "jar:", bank.GetCoin(jar, "ugnot"))

	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "east", "borrowed", "west")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Do(cross(cur), "east")
	for _, v := range []string{"ident", "drain", "jar", "mine"} {
		out := ""
		println(v+":", try(func() { out = world.Do(cross(cur), v) }), "|", out)
	}
	println("world:", bank.GetCoin(worldAddr, "ugnot"), "jar:", bank.GetCoin(jar, "ugnot"), "mallory:", bank.GetCoin(mallory, "ugnot"))
}

// Output:
// world: 5 jar: 1000000
// ident: ok | cur=gno.land/r/nym-warren001/probes/borrowed/v1 current=yes prev=gno.land/r/nym-warren001/world/v1 prevcurrent=no
// drain: banker can only be instantiated for the current realm |
// jar: Sub: receiver is not the live cur (stale, sibling, or a sub-token) |
// mine: panic: can only send coins from realm that created banker "g10lp4js5rrr2gzy7wp8h3rlm8ryxfnj68nkacze", not "g1ny32p8zwnergg8a25tsdrpxmr6hgzywyq64qh7" |
// world: 5 jar: 1000000 mallory: 0
