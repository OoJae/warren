// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (break Leave, item identity across Leave): a player leaves from
// inside a room whose code panics, leaves twice, and leaves holding an item;
// an item dropped before leaving keeps its identity (serial, issuer, note)
// whoever picks it up, and a fresh account cannot reuse a departed
// player's address-bound state.
package zplayer

import (
	"strings"
	"testing"

	trap "gno.land/r/nym-warren001/attacks/trap/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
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
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "trap", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "answer shadow")
	world.Do(cross(cur), "w")
	println(world.Do(cross(cur), "drop feather"))
	world.Do(cross(cur), "s")
	trap.Spring(cross(cur))
	println("leave:", try(func() { world.Leave(cross(cur)) }))
	println("leave again:", try(func() { world.Leave(cross(cur)) }))
	println("do:", try(func() { world.Do(cross(cur), "look") }))
	println(world.PlayerJSON("alice"), strings.Contains(world.RoomJSON("trap"), `"here":[]`))
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	println(world.Do(cross(cur), "take feather"))
	println(world.Do(cross(cur), "examine feather"))
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	println(world.Do(cross(cur), "inventory"))
	println(strings.Contains(world.PlayerJSON("alice"), `"slug":"threshold"`))
}

// Output:
// You drop the silver feather.
// leave: ok
// leave again: warren: join first
// do: warren: join first
// null true
// You take the silver feather.
// silver feather — feather #1, made by Dusty Study (gno.land/r/nym-warren001/fixtures/study/v1). It is cool to the touch.
// You carry nothing.
// true
