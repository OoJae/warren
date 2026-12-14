// PKGPATH: gno.land/r/nym-warren001/zplayer

// A payout: alice plays the Star Chart, walks into the funded strongbox
// and dials her combination. The room's realm pays her from its own
// address and stores no more bytes (its Storage line is 0): her address
// overwrites a free slot of the same length. Against z3 (the same without
// the dial), the world stores only the echo's line in the room's log.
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
	before := banker.NewReadonlyBanker().GetCoin(alice, "ugnot")
	println(world.Do(cross(cur), "dial "+templates.Code(path, alice, 4)+" on strongbox"))
	println("alice got", banker.NewReadonlyBanker().GetCoin(alice, "ugnot")-before, "ugnot; purse", bounty.Purse(), "ugnot")
	println(world.Do(cross(cur), "dial "+templates.Code(path, alice, 4)+" on strongbox"))
}

// Output:
// The strongbox swings open. This room has just paid 0.1 GNOT to g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh.
// Small print: the command that opens the box pays its own fee and storage deposit, about 0.03 GNOT, so a winner clears about 0.07 GNOT.
// alice got 100000 ugnot; purse 400000 ugnot
// The strongbox knows you: it has paid you already.

// Storage:
// gno.land/r/nym-warren001/annex/bounty/v1: 0
// gno.land/r/nym-warren001/rooms/library/v1: 0
// gno.land/r/nym-warren001/rooms/observatory/v1: 0
// gno.land/r/nym-warren001/rooms/tinker/v1: 0
// gno.land/r/nym-warren001/world/v1: 28145
// gno.land/r/nym-warren001/zplayer: 0
