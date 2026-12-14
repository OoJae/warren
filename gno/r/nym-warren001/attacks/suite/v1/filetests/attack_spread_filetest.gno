// PKGPATH: gno.land/r/nym-warren001/zplayer

// Twin of attack_grind (read that first): the same run, with the N
// accounts spread over the shelves as honest ones are rather than ground
// onto bob's. attack_grind's Gas minus this one's is what grinding costs.
package zplayer

import (
	"strconv"
	"strings"
	"testing"

	world "gno.land/r/nym-warren001/world/v1"
)

const (
	bob   = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	aim   = false                                               // ground onto bob's shelves, or spread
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
// 1190949125

// Output:
// Welcome to the Warren, bob!
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: none
// Here: b100599ob, a100598ob, z100597ob, y100596ob, x100595ob, w100594ob, v100593ob, u100592ob and 23 or more others.
// == The Threshold ==
// A wide hall of worn stone, warm with torchlight: the crossroads at the heart of the Warren. Its doors lead to the first rooms; builders open new ways in from the portal hall. Type look to see where you are, 'hello to greet whoever is here, and help for everything else.
// Exits: none
// Here: b100599ob, a100598ob, z100597ob, y100596ob, x100595ob, w100594ob, v100593ob, u100592ob and 23 or more others.
// "players":601,
// true true
