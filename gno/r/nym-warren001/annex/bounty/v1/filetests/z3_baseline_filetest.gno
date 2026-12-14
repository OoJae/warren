// PKGPATH: gno.land/r/nym-warren001/zplayer

// z1 without the dial: alice plays the Star Chart and walks into the funded
// strongbox. The world's Storage line here, against z1's, is what the
// payout stores in the world at the winner's deposit: the room's log line
// for its echo, and nothing else (no solve, no scene change).
package zplayer

import (
	"chain"
	"chain/banker"
	"testing"

	"gno.land/p/nym-warren001/templates/v1"
	bounty "gno.land/r/nym-warren001/annex/bounty/v1"
	_ "gno.land/r/nym-warren001/rooms/library/v1"
	_ "gno.land/r/nym-warren001/rooms/observatory/v1"
	_ "gno.land/r/nym-warren001/rooms/tinker/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the rooms' owner under test
	path   = "gno.land/r/nym-warren001/annex/bounty/v1"
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "library", "west")
	world.Dig(cross(cur), "library", "north", "tinker", "south")
	world.Dig(cross(cur), "library", "up", "observatory", "down")
	world.Dig(cross(cur), "library", "south", "bounty", "north")
	testing.IssueCoins(chain.PackageAddress(path), chain.Coins{{Denom: "ugnot", Amount: 500000}})
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 500000}})
	bounty.Fund(cross(cur))
	testing.SetOriginSend(nil)

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	bearing := templates.Code("gno.land/r/nym-warren001/rooms/observatory/v1", alice, 4)
	for _, c := range []string{"e", "read riddle", "answer star", "n", "pull lever", "assemble lens", "s", "u", "dial " + bearing, "d", "s"} {
		world.Do(cross(cur), c)
	}
	println("purse", bounty.Purse(), "ugnot; alice holds", banker.NewReadonlyBanker().GetCoin(alice, "ugnot"), "ugnot")
}

// Output:
// purse 500000 ugnot; alice holds 0 ugnot

// Storage:
// gno.land/r/nym-warren001/annex/bounty/v1: 0
// gno.land/r/nym-warren001/rooms/library/v1: 0
// gno.land/r/nym-warren001/rooms/observatory/v1: 0
// gno.land/r/nym-warren001/rooms/tinker/v1: 0
// gno.land/r/nym-warren001/world/v1: 28037
// gno.land/r/nym-warren001/zplayer: 0
