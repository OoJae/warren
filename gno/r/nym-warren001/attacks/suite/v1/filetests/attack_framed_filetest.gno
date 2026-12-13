// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (owner spoofing): a realm registers itself naming an honest
// builder, carol, as its owner, so that the room and everything it says
// would be shown as hers. The world believes a room's owner only from the
// account that signs the registering transaction (the deployer, for a room
// that registers from init): mallory's attempt is refused and changes
// nothing. When carol herself signs a call that registers it, the room is
// hers; ownership is attested by her signature, and she may hand it on.
// Handing on is an offer the new owner must accept, so mallory cannot push
// a room of her own onto carol with TransferRoom either: until carol calls
// AcceptRoom, the room stays mallory's, and nobody else can accept for her.
package zplayer

import (
	"strings"
	"testing"

	framer "gno.land/r/nym-warren001/attacks/framer/v1"
	_ "gno.land/r/nym-warren001/attacks/usurper/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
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
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("mallory signs:", try(func() { framer.Register(cross(cur)) }))
	println(world.RoomJSON("framer"))
	testing.SetRealm(testing.NewUserRealm(carol))
	println("carol signs:", try(func() { framer.Register(cross(cur)) }))
	println(strings.Contains(world.RoomJSON("framer"), `"owner":"`+string(carol)+`"`))

	// mallory hands her own room to carol, unasked.
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("mallory offers:", try(func() { world.TransferRoom(cross(cur), "usurper", carol) }))
	r := world.RoomJSON("usurper")
	println(strings.Contains(r, `"owner":"`+string(mallory)+`","offer":"`+string(carol)+`"`))
	testing.SetRealm(testing.NewUserRealm(bob))
	println("bob accepts:", try(func() { world.AcceptRoom(cross(cur), "usurper") }))
	testing.SetRealm(testing.NewUserRealm(mallory))
	println("mallory accepts:", try(func() { world.AcceptRoom(cross(cur), "usurper") }))
	println("mallory withdraws:", try(func() { world.TransferRoom(cross(cur), "usurper", mallory) }))
	testing.SetRealm(testing.NewUserRealm(carol))
	println("carol accepts too late:", try(func() { world.AcceptRoom(cross(cur), "usurper") }))
	println(strings.Contains(world.RoomJSON("usurper"), `"owner":"`+string(mallory)+`","offer":"",`))
}

// Output:
// mallory signs: warren: a room's owner must be the account that signs its registration; hand it on with TransferRoom
// null
// carol signs: ok
// true
// mallory offers: ok
// true
// bob accepts: warren: usurper has not been offered to you
// mallory accepts: warren: usurper has not been offered to you
// mallory withdraws: ok
// carol accepts too late: warren: usurper has not been offered to you
// true
