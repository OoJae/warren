// PKGPATH: gno.land/r/nym-warren001/zplayer

// What the mural refuses: a paint from someone who has not joined, outside
// the wall or in no colour, a second paint before the brush dries, and a
// Repaint by anyone but the owner, with coins, or outside the wall. The
// owner's Repaint (the control) works, in place: the mural's realm stores
// no more bytes after it.
package zplayer

import (
	"chain"
	"testing"

	mural "gno.land/r/nym-warren001/annex/mural/v1"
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
	world.Dig(cross(cur), "threshold", "north", "mural", "south")
	testing.SetRealm(testing.NewUserRealm(alice))
	println("not joined:", try(func() { world.Do(cross(cur), "paint 1 1 r") }))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	for _, c := range []string{"paint", "paint 0 1 r", "paint 1 8 r", "paint 1 1", "paint 1 1 red", "paint 1 1 q"} {
		println(c+":", world.Do(cross(cur), c))
	}
	println(world.Do(cross(cur), "paint 1 1 r"))
	println(world.Do(cross(cur), "paint 1 2 r"))

	testing.SetRealm(testing.NewUserRealm(mallory))
	println("mallory:", try(func() { mural.Repaint(cross(cur), 1, 1, "x") }))
	testing.SetRealm(testing.NewUserRealm(author))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1}})
	println("coins:", try(func() { mural.Repaint(cross(cur), 1, 1, "x") }))
	testing.SetOriginSend(nil)
	println("outside:", try(func() { mural.Repaint(cross(cur), 32, 1, "xx") }))
	println("colour:", try(func() { mural.Repaint(cross(cur), 1, 1, "q") }))
	println("owner:", try(func() { mural.Repaint(cross(cur), 1, 1, "x") }))
	println(mural.Pixels()[:8])
}

// Output:
// not joined: warren: join first
// paint: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// paint 0 1 r: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// paint 1 8 r: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// paint 1 1: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// paint 1 1 red: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// paint 1 1 q: Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.
// You paint tile 1,1 red. Examine the mural to see it.
// Your brush is still wet. Wait 16 more blocks.
// mallory: mural: only the room's owner can repaint
// coins: mural: Repaint takes no coins
// outside: mural: the colours must fit in row y (1-7) from column x (1-32)
// colour: mural: colours are letters of roygbpwkx
// owner: ok
// ........

// Storage:
// gno.land/r/nym-warren001/annex/mural/v1: 0
// gno.land/r/nym-warren001/world/v1: 8957
// gno.land/r/nym-warren001/zplayer: 0
