// PKGPATH: gno.land/r/nym-warren001/zplayer

// Carving, visiting and erasing: the alcoves' realm stores no more bytes
// (its Storage line is 0), because each carve or erase rewrites a slot at
// the length it was made with. The world stores the players and the
// room's log of the carve and the erase.
package zplayer

import (
	"testing"

	_ "gno.land/r/nym-warren001/annex/alcoves/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob    = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test
)

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(author))
	world.Dig(cross(cur), "threshold", "north", "alcoves", "south")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "carve nook A quiet nook with a green lamp, and the smell of rain on the stones outside. Sit as long as you like."))
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	world.Do(cross(cur), "n")
	println(world.Do(cross(cur), "visit nook"))
	println(world.Do(cross(cur), "carve den Short."))
	println(world.Do(cross(cur), "erase den"))
}

// Output:
// You carve the alcove nook into the rock and furnish it with your words. It is yours: only you, or this hall's owner, can erase it.
// Others will read it as player-written and unreviewed: visit nook.
// Alcove nook, carved by g1v9kx...40gh. Player-written; no steward has read it:
// "A quiet nook with a green lamp, and the smell of rain on the stones outside. Sit as long as you like."
// You carve the alcove den into the rock and furnish it with your words. It is yours: only you, or this hall's owner, can erase it.
// Others will read it as player-written and unreviewed: visit den.
// You erase the alcove den. Its niche stands bare for someone else.

// Storage:
// gno.land/r/nym-warren001/annex/alcoves/v1: 0
// gno.land/r/nym-warren001/world/v1: 11453
// gno.land/r/nym-warren001/zplayer: 0
