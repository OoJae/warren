// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 steal, forged ItemRef): a room burns items the command did not
// name: everything in ctx.Held, an ItemRef it forges from a serial (its own
// player's item, or another player's), and a named item twice. The world
// checks Takes against the items it matched itself; taking a named item
// (the control case) works.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/thief/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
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
	world.Dig(cross(cur), "threshold", "south", "thief", "north")

	// Alice and bob each earn a silver feather (serials 1 and 2).
	for _, p := range []struct {
		addr address
		name string
	}{{alice, "alice"}, {bob, "bob"}} {
		testing.SetRealm(testing.NewUserRealm(p.addr))
		world.Join(cross(cur), p.name)
		world.Do(cross(cur), "e")
		world.Do(cross(cur), "answer shadow")
		world.Do(cross(cur), "w")
	}

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Do(cross(cur), "s")
	println("jostle:", try(func() { world.Do(cross(cur), "jostle") }))
	println("forge 1:", try(func() { world.Do(cross(cur), "forge 1") }))
	println("forge 2:", try(func() { world.Do(cross(cur), "forge 2") }))
	println("haggle:", try(func() { world.Do(cross(cur), "haggle feather") }))
	println(world.Do(cross(cur), "inventory"))
	println(world.Do(cross(cur), "trade feather"))
	println(world.Do(cross(cur), "inventory"))
	b := world.PlayerJSON("bob")
	println(strings.Contains(b, `"inventory":[{"serial":2,"kind":"feather","name":"silver feather","issuer":"gno.land/r/nym-warren001/fixtures/study/v1"`))
}

// Output:
// jostle: warren: room thief: take of an item the command did not name
// forge 1: warren: room thief: take of an item the command did not name
// forge 2: warren: room thief: take of an item the command did not name
// haggle: warren: room thief: duplicate take
// You carry: silver feather (feather, from Dusty Study).
// A fair trade.
// You carry: copper coin (coin, from The Pickpocket's Alley).
// true
