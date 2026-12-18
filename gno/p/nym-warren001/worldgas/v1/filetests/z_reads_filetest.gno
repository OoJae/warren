// PKGPATH: gno.land/r/nym-warren001/zreads

// The typed reads (Solved, Holds, NameOf, SolvesOf) asked as they are
// meant to be: by a room's handler in its own realm while the world runs
// a command, and by another realm afterwards. alice's address shelf has
// split into a tree first (71 keys, a node holds 64), so every read about
// her walks it. The room hands out a look-alike feather, which Holds must
// not take for the study's. z_reads_play is the same run without the
// reads: the world's Storage line is the same, so the reads stored
// nothing. (The Gas difference also counts this file's own checks, the
// 100 KB room string among them.)
package zreads

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kit/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice  = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // testutils.TestAddress("alice")
	bob    = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // testutils.TestAddress("bob")
	carol  = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // testutils.TestAddress("carol"), never joins
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
	study  = "gno.land/r/nym-warren001/fixtures/study/v1"
	self   = "gno.land/r/nym-warren001/zreads"
	mates  = 70 // accounts on alice's address shelf
)

// shelfOf is the world's shelf hash (world/v1 world.gno), which anyone can read.
func shelfOf(key string) int {
	n := len(key)
	return (int(key[0])*7 + int(key[n-1])*31 + int(key[n-2])*131 + n) % 16
}

// mate is the i-th account on alice's shelf: the same first byte, last two
// bytes and length as her address.
func mate(i int) address {
	return address("g1" + strconv.Itoa(100000+i) + strings.Repeat("q", 30) + "gh")
}

// handle is the room's handler. "knock friend" comes from a player who
// solved the study and holds its feather, any other knock from one who did
// not: the reads must say so while the world runs the command, or the
// command fails. A stranger with empty hands gets a look-alike feather.
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb != "knock" {
		return kit.Unknown(ctx)
	}
	friend := ctx.Arg(0) == "friend"
	solves := 0
	if friend {
		solves = 1
	}
	if world.Solved(ctx.Actor, study) != friend || world.Solved(ctx.Actor, "study") != friend ||
		world.Holds(ctx.Actor, study, "feather") != friend || world.Solved(ctx.Actor, self) ||
		world.NameOf(ctx.Actor) != ctx.Name || world.SolvesOf(ctx.Actor) != solves {
		panic("a typed read answered wrong inside the handler")
	}
	if friend {
		return kit.Say("The door swings open.").Solve()
	}
	if len(ctx.Held) == 0 {
		return kit.Say("The door stays shut. A grey feather drifts down.").Give("feather", "silver feather", "")
	}
	return kit.Say("The door stays shut.")
}

func main(cur realm) {
	testing.SetOriginCaller(author)
	testing.SetRealm(testing.NewCodeRealm(self))
	world.RegisterRoom(cross(cur), kit.Spec{Owner: author, Title: "Reading Room", Blurb: "A door with a brass knocker.", Verbs: "knock"}, nil, handle)
	testing.SetRealm(testing.NewUserRealm(author))
	world.Join(cross(cur), "author")
	world.Dig(cross(cur), "threshold", "east", "study", "west")
	world.Dig(cross(cur), "study", "north", "zreads", "south")

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	same := true
	for i := 0; i < mates; i++ {
		same = same && shelfOf(string(mate(i))) == shelfOf(string(alice))
		testing.SetRealm(testing.NewUserRealm(mate(i)))
		world.Join(cross(cur), "mate"+strconv.Itoa(100000+i))
	}
	println("one shelf:", same)

	testing.SetRealm(testing.NewUserRealm(bob))
	world.Join(cross(cur), "bob")
	world.Do(cross(cur), "east")
	world.Do(cross(cur), "north")
	println(world.Do(cross(cur), "knock stranger"))
	println(world.Do(cross(cur), "knock stranger"))

	testing.SetRealm(testing.NewUserRealm(alice))
	world.Do(cross(cur), "east")
	world.Do(cross(cur), "read book")
	world.Do(cross(cur), "answer shadow")
	world.Do(cross(cur), "north")
	println(world.Do(cross(cur), "knock friend"))

	// From this realm, after the commands.
	println("alice:", world.Solved(alice, study), world.Solved(alice, "study"), world.Solved(alice, self), world.Solved(alice, "zreads"),
		world.Holds(alice, study, "feather"), world.Holds(alice, study, ""), world.NameOf(alice), world.SolvesOf(alice))
	println("alice, wrong:", world.Solved(alice, study+"/"), world.Solved(alice, "Study"), world.Solved(alice, strings.Repeat("x", 100000)),
		world.Holds(alice, "", "feather"), world.Holds(alice, self, ""), world.Holds(alice, study, "silver feather"))
	println("bob:", world.Solved(bob, study), world.Solved(bob, self), world.Holds(bob, study, "feather"), world.Holds(bob, self, "feather"),
		world.NameOf(bob), world.SolvesOf(bob))
	println("carol:", world.Solved(carol, study), world.Holds(carol, study, ""), world.NameOf(carol) == "", world.SolvesOf(carol))
	println("a mate:", world.NameOf(mate(40)), world.SolvesOf(mate(40)), world.Solved(mate(40), study))
}

// Output:
// one shelf: true
// The door stays shut. A grey feather drifts down.
// The door stays shut.
// The door swings open.
// alice: true true true true true true alice 2
// alice, wrong: false false false false false false
// bob: false false false true bob 0
// carol: false false true 0
// a mate: mate100040 0 false

// Gas:
// 170700756

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 208765
// gno.land/r/nym-warren001/zreads: 14
