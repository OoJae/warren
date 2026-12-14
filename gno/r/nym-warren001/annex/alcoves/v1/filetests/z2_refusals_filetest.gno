// PKGPATH: gno.land/r/nym-warren001/zplayer

// What the alcoves refuse: an Erase from a wallet by anyone but the
// writer or the room's owner, with coins, through a realm, or of an alcove
// that is not there; and a carve by someone who has not joined. Nothing in
// the alcoves' realm changes (its Storage line is 0).
package zplayer

import (
	"chain"
	"testing"

	alcoves "gno.land/r/nym-warren001/annex/alcoves/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory")
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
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
	world.Dig(cross(cur), "threshold", "north", "alcoves", "south")
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("not joined:", try(func() { world.Do(cross(cur), "carve nook Words.") }))
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	world.Do(cross(cur), "carve nook Words.")

	testing.SetRealm(testing.NewUserRealm(mallory))
	println("mallory:", try(func() { alcoves.Erase(cross(cur), "nook") }))
	println("no such:", try(func() { alcoves.Erase(cross(cur), "nowhere") }))
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1}})
	println("coins:", try(func() { alcoves.Erase(cross(cur), "nook") }))
	testing.SetOriginSend(nil)
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/nym-warren001/zpuppet"))
	println("from a realm:", try(func() { alcoves.Erase(cross(cur), "nook") }))
	testing.SetRealm(testing.NewUserRealm(author))
	println("owner:", try(func() { alcoves.Erase(cross(cur), "nook") }))
}

// Output:
// not joined: warren: join first
// mallory: alcoves: only its writer or the room's owner can erase an alcove
// no such: alcoves: there is no alcove called "nowhere"
// coins: alcoves: Erase takes no coins
// from a realm: alcoves: call Erase directly from a wallet
// owner: ok

// Storage:
// gno.land/r/nym-warren001/annex/alcoves/v1: 0
// gno.land/r/nym-warren001/world/v1: 8240
// gno.land/r/nym-warren001/zplayer: 0
