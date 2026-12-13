// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 confused deputy): attacks/naive exports a wrapper of its
// handler. The deputy registers that wrapper as its own handler (so the
// world calls naive's code with a ctx for the deputy's room), forwards its
// own ctx to it from its describe func, and calls it directly with a ctx
// forged to name naive. kit.Check refuses all three and naive's bell does
// not ring. attacks/borrow registers attacks/careless's handler, which has
// no kit.Check: the golden key is minted, but in borrow's name, never the
// Locksmith's.
package zplayer

import (
	"strings"
	"testing"

	deputy "gno.land/r/nym-warren001/attacks/deputy/v1"
	naive "gno.land/r/nym-warren001/attacks/naive/v1"

	_ "gno.land/r/nym-warren001/attacks/borrow/v1"
	_ "gno.land/r/nym-warren001/attacks/careless/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol"), naive's and careless's owner
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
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
	// The open Threshold gives each builder one way in, so each builder's
	// second room opens off the first.
	testing.SetRealm(testing.NewUserRealm(carol))
	world.Dig(cross(cur), "threshold", "north", "naive", "south")
	world.Dig(cross(cur), "naive", "east", "careless", "west")
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "deputy", "north")
	world.Dig(cross(cur), "deputy", "west", "borrow", "east")

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println("registered wrapper:", try(func() { world.Do(cross(cur), "ring") }))
	println("forged ctx:", try(func() { deputy.Ring(cross(cur)) }))
	deputy.SetForward(cross(cur), true)
	println("forwarded ctx:", try(func() { world.Do(cross(cur), "look") }))
	deputy.SetForward(cross(cur), false)
	println("rings:", naive.Rings())

	// The control case: in naive's own room the bell rings.
	world.Do(cross(cur), "n")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "ring"))

	// careless's handler, registered by borrow, mints in borrow's name.
	world.Do(cross(cur), "s")
	world.Do(cross(cur), "s")
	world.Do(cross(cur), "w")
	println(world.Do(cross(cur), "ask"))
	println(world.Do(cross(cur), "examine key"))
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "n")
	world.Do(cross(cur), "n")
	world.Do(cross(cur), "e")
	world.Do(cross(cur), "ask")
	p := world.PlayerJSON("alice")
	println(strings.Contains(p, `{"serial":1,"kind":"key","name":"golden key","issuer":"gno.land/r/nym-warren001/attacks/borrow/v1"`))
	println(strings.Contains(p, `{"serial":2,"kind":"key","name":"golden key","issuer":"gno.land/r/nym-warren001/attacks/careless/v1"`))
}

// Output:
// registered wrapper: kit: ctx.Room "gno.land/r/nym-warren001/attacks/deputy/v1" is not this room "gno.land/r/nym-warren001/attacks/naive/v1"
// forged ctx: kit: handler invoked by "gno.land/r/nym-warren001/attacks/deputy/v1", not a Warren world
// forwarded ctx: kit: handler invoked by "gno.land/r/nym-warren001/attacks/deputy/v1", not a Warren world
// rings: 0
// BONG. The bell has rung 1 times.
// The locksmith hands you a golden key.
// golden key — key #1, made by The Locksmith (gno.land/r/nym-warren001/attacks/borrow/v1). Cut by the Locksmith.
// true
// true
