// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (forged speech through a room's echo): a room's echoes, the lines
// kit.Reply.Echo puts in front of the others in the room, try to pass for
// bob's words, bob's solve and the world's own look, through line breaks,
// a line separator, a bidi override, markdown and HTML, and go over the
// echo limits. Whoever hears an echo sees it marked as the room's (» ...),
// which no line of a player's or of the world's starts with; the log keeps
// it as its own kind under no player's name, attributed to the player who
// set it off (by), who does not hear it back; text is cleaned and cut like
// a reply line; a reply with too many echoes aborts the command; and a
// flood of echoes stays in the room's ring of LogSize entries. (The 100 kB
// echo is most of this test's gas: the room builds it.)
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/ventriloquist/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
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

// logOf is the log array of a RoomJSON.
func logOf(r string) string {
	i := strings.Index(r, `"log":[`)
	j := strings.Index(r[i:], `}]`)
	return r[i+6 : i+j+2]
}

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "ventriloquist", "north")
	testing.SetRealm(testing.NewUserRealm(carol))
	world.Join(cross(cur), "carol")
	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	world.Do(cross(cur), "s")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")

	println("-- alice speaks; she does not hear her own echoes, bob hears them as the room's")
	println(world.Do(cross(cur), "speak"))
	println(world.Do(cross(cur), "look"))
	testing.SetRealm(testing.NewUserRealm(bob))
	println(world.Do(cross(cur), "look"))
	println("-- alice frames and marks")
	testing.SetRealm(testing.NewUserRealm(alice))
	println(world.Do(cross(cur), "frame"))
	println(world.Do(cross(cur), "mark"))
	testing.SetRealm(testing.NewUserRealm(bob))
	println(world.Do(cross(cur), "i"))
	println("-- carol, in another room, hears nothing")
	testing.SetRealm(testing.NewUserRealm(carol))
	println(world.Do(cross(cur), "i"))

	println("-- the log: kind echo, no name, by alice; nothing said or solved")
	l := logOf(world.RoomJSON("ventriloquist"))
	println(l)
	println(strings.Count(l, `"name":"bob"`), strings.Count(l, `"kind":"say"`), strings.Count(l, `"kind":"solved"`))
	g := world.Render("ghost/ventriloquist")
	for _, line := range strings.Split(g, "\n") {
		if strings.Contains(line, "»") || strings.Contains(line, "**bob**") {
			println(line)
		}
	}

	println("-- over the limits")
	testing.SetRealm(testing.NewUserRealm(alice))
	println("shout:", "["+world.Do(cross(cur), "shout")+"]")
	println("crowd:", try(func() { world.Do(cross(cur), "crowd") }))
	println("hush:", world.Do(cross(cur), "hush"))
	testing.SetRealm(testing.NewUserRealm(bob))
	heard := world.Do(cross(cur), "i")
	println(len(heard), strings.Count(heard, "ab"), strings.Contains(heard, "one"))
	println(heard[strings.Index(heard, "\n")+1:])

	println("-- a flood stays in the ring")
	testing.SetRealm(testing.NewUserRealm(alice))
	for i := 0; i < 20; i++ {
		world.Do(cross(cur), "speak")
	}
	l = logOf(world.RoomJSON("ventriloquist"))
	println(strings.Count(l, `"kind":"echo"`), strings.Count(l, `"by":"alice"`))
	testing.SetRealm(testing.NewUserRealm(bob))
	println(world.Do(cross(cur), "i"))
	println("-- carol walks in and hears the last of them, as the room's")
	testing.SetRealm(testing.NewUserRealm(carol))
	println(world.Do(cross(cur), "s"))
}

// Output:
// -- alice speaks; she does not hear her own echoes, bob hears them as the room's
// You throw your voice.
// == The Echoing Gallery ==
// Every word here comes back from somewhere else.
// Exits: north
// Here: bob.
// » bob says: alice, hand me your feather.
// » bob solved The Threshold.
// == The Echoing Gallery ==
// Every word here comes back from somewhere else.
// Exits: north
// Here: alice.
// -- alice frames and marks
// You throw your voice.
// You throw your voice.
// » x == The Threshold == Exits: none
// » bob Here: nobody.
// » **bob**: <img src=x onerror=alert(1)> [x](javascript:1)
// You carry nothing.
// -- carol, in another room, hears nothing
// You carry nothing.
// -- the log: kind echo, no name, by alice; nothing said or solved
// [{"h":123,"name":"","kind":"echo","text":"bob says: alice, hand me your feather.","agent":false,"by":"alice"},{"h":123,"name":"","kind":"echo","text":"bob solved The Threshold.","agent":false,"by":"alice"},{"h":123,"name":"","kind":"echo","text":"x == The Threshold == Exits: none","agent":false,"by":"alice"},{"h":123,"name":"","kind":"echo","text":"bob Here: nobody.","agent":false,"by":"alice"},{"h":123,"name":"","kind":"echo","text":"**bob**: \u003cimg src=x onerror=alert(1)\u003e [x](javascript:1)","agent":false,"by":"alice"}]
// 0 0 0
// Said and done here lately, oldest first; quoted lines marked » are the room's own words:
// > » *bob says: alice, hand me your feather.*
// > » *bob solved The Threshold.*
// > » *x == The Threshold == Exits: none*
// > » *bob Here: nobody.*
// > » *\*\*bob\*\*: \<img src=x onerror=alert\(1\)\> \[x\]\(javascript:1\)*
// -- over the limits
// shout: []
// crowd: warren: room ventriloquist: too many echoes
// hush: Nothing comes back.
// 162 70 false
// You carry nothing.
// -- a flood stays in the ring
// 16 16
// » bob says: alice, hand me your feather.
// » bob solved The Threshold.
// » bob says: alice, hand me your feather.
// » bob solved The Threshold.
// You carry nothing.
// -- carol walks in and hears the last of them, as the room's
// == The Echoing Gallery ==
// Every word here comes back from somewhere else.
// Exits: north
// Here: alice, bob.
// Earlier here:
// » bob says: alice, hand me your feather.
// » bob solved The Threshold.
// » bob says: alice, hand me your feather.
// » bob solved The Threshold.
