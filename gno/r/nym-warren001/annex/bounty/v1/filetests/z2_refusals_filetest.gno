// PKGPATH: gno.land/r/nym-warren001/zplayer

// What the strongbox refuses, and what it pays nobody for: a dial with no
// star chart, a declared AI resident, a Fund by anyone but the owner or in
// another denomination, a Withdraw before it closes or by a stranger, and
// calls made through a realm rather than from a wallet. Nothing in its
// realm changes (its Storage line is 0) and nothing leaves its purse.
package zplayer

import (
	"chain"
	"testing"

	bounty "gno.land/r/nym-warren001/annex/bounty/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory")
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
	path    = "gno.land/r/nym-warren001/annex/bounty/v1"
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
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "south", "bounty", "north")
	testing.IssueCoins(chain.PackageAddress(path), chain.Coins{{Denom: "ugnot", Amount: 500000}})

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println(world.Do(cross(cur), "dial 1234 on strongbox"))
	println(world.Do(cross(cur), "read plate"))
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Join(cross(cur), "mallory")
	world.DeclareResident(cross(cur), "", "ai", "a model", "an operator")
	world.Do(cross(cur), "s")
	println(world.Do(cross(cur), "dial 1234 on strongbox"))

	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1000}})
	println("mallory funds:", try(func() { bounty.Fund(cross(cur)) }))
	testing.SetOriginSend(nil)
	println("mallory withdraws:", try(func() { bounty.Withdraw(cross(cur)) }))
	testing.SetRealm(testing.NewUserRealm(author))
	testing.SetOriginSend(chain.Coins{{Denom: "foo", Amount: 1000}})
	println("foo:", try(func() { bounty.Fund(cross(cur)) }))
	testing.SetOriginSend(nil)
	println("nothing sent:", try(func() { bounty.Fund(cross(cur)) }))
	println("early:", try(func() { bounty.Withdraw(cross(cur)) }))
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/zpuppet"))
	println("from a realm:", try(func() { bounty.Withdraw(cross(cur)) }))
	println("purse:", bounty.Purse(), "left:", bounty.Left())
}

// Output:
// The dial will not turn: the strongbox wants a star chart from the Observatory, one that has not opened it before.
// The plate reads: THE FIRST 5 TO OPEN ME ARE PAID 0.1 GNOT EACH, BY THIS ROOM. 5 left; it pays until block 172923.
// Small print: the command that opens the box pays its own fee and storage deposit, about 0.03 GNOT, so a winner clears about 0.07 GNOT.
// Below it a row of four dark digits waits for someone who carries a star chart from the Observatory.
// The strongbox pays players, and you are a declared AI resident: the dial will not turn for you.
// mallory funds: bounty: only the room's owner funds the strongbox
// mallory withdraws: bounty: only the room's owner may withdraw
// foo: bounty: fund it with ugnot attached to the call, e.g. -send 500000ugnot
// nothing sent: bounty: fund it with ugnot attached to the call, e.g. -send 500000ugnot
// early: bounty: the strongbox pays until block 172923; withdraw after it
// from a realm: bounty: call Withdraw directly from a wallet
// purse: 500000 left: 5

// Storage:
// gno.land/r/nym-warren001/annex/bounty/v1: 0
// gno.land/r/nym-warren001/world/v1: 12231
// gno.land/r/nym-warren001/zplayer: 0
