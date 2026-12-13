// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§9.7 shelf grinding): the player indexes are hash tables whose
// hash (shelfOf) is public and cheap to aim at, so mallory joins N
// accounts whose addresses and names she ground offline to land on bob's
// two shelves (by address: bob's first and last two characters and
// length; by name: a first letter that makes up the difference). Before
// each shelf was a tree, every one of bob's commands loaded every entry
// on his shelf, and every Join there rewrote it. Now a shelf is a B+ tree
// of nodes of at most 64 keys, so bob's commands load one bounded
// node a level, and the levels grow with the logarithm of N.
//
// The Gas golden pins the run: N Joins, bob's Join and Looks looks. Its
// twin attack_spread is the same run with the N accounts spread over the
// shelves as honest ones are; the difference is what the grinding costs.
// (Filetest gas leaves out most of the store's reads, which were most of
// the old cost. On chain, on gnodev, the victim's look with 600 ground
// accounts on her shelves cost 14.2M gas before the trees and 9.5M after;
// with 2,000, 20.4M and 8.5M; her Join among the 600, 79.1M and 18.5M. A
// look on an honest shelf costs 7.6M, as before.)
package zplayer

import (
	"strconv"
	"strings"
	"testing"

	world "gno.land/r/nym-warren001/world/v1"
)

const (
	bob   = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	aim   = true                                                // ground onto bob's shelves, or spread
	N     = 600                                                 // accounts
	Looks = 20                                                  // bob's commands
)

// shelfOf is the world's shelf hash (world/v1 world.gno), which anyone can read.
func shelfOf(key string) int {
	n := len(key)
	return (int(key[0])*7 + int(key[n-1])*31 + int(key[n-2])*131 + n) % 16
}

func main(cur realm) {
	// The first letter that puts a name of 9 bytes ending in "ob" on bob's
	// name shelf.
	first := byte('a')
	for shelfOf(string(first)+"123456ob") != shelfOf("bob") {
		first++
	}
	tail := string(bob)[len(bob)-2:]
	for i := 0; i < N; i++ {
		s := strconv.Itoa(100000 + i)
		c := first
		if !aim {
			tail, c = s[4:], 'a'+byte(i%26)
		}
		a := address("g1" + s + strings.Repeat("q", len(bob)-10) + tail)
		testing.SetRealm(testing.NewUserRealm(a))
		world.Join(cross(cur), string(c)+s+"ob")
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	println(world.Join(cross(cur), "bob"))
	out := ""
	for i := 0; i < Looks; i++ {
		out = world.Do(cross(cur), "look")
	}
	println(out)
	w := world.WorldJSON()
	println(w[strings.Index(w, `"players"`) : strings.Index(w, `"players"`)+14])
	p := world.PlayerJSON(string(first) + "100599ob")
	println(strings.Contains(world.PlayerJSON("bob"), `"name":"bob"`), aim == strings.Contains(p, `"name":"`+string(first)+`100599ob"`))
}

// Gas:
// 1300979872

// Output:
// Welcome to the Warren, bob!
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: none
// Here: h100599ob, h100598ob, h100597ob, h100596ob, h100595ob, h100594ob, h100593ob, h100592ob and 23 or more others.
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: none
// Here: h100599ob, h100598ob, h100597ob, h100596ob, h100595ob, h100594ob, h100593ob, h100592ob and 23 or more others.
// "players":601,
// true true
