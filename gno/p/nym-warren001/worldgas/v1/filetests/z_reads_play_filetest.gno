// PKGPATH: gno.land/r/nym-warren001/zreads

// z_reads without the reads: the same rooms, players and commands, and a
// handler that gives the same replies without asking. Its baseline.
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
	author = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
	self   = "gno.land/r/nym-warren001/zreads"
	mates  = 70
)

func mate(i int) address {
	return address("g1" + strconv.Itoa(100000+i) + strings.Repeat("q", 30) + "gh")
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb != "knock" {
		return kit.Unknown(ctx)
	}
	if ctx.Arg(0) == "friend" {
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
	for i := 0; i < mates; i++ {
		testing.SetRealm(testing.NewUserRealm(mate(i)))
		world.Join(cross(cur), "mate"+strconv.Itoa(100000+i))
	}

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
}

// Output:
// The door stays shut. A grey feather drifts down.
// The door stays shut.
// The door swings open.

// Gas:
// 146806983

// Storage:
// gno.land/r/nym-warren001/fixtures/study/v1: 0
// gno.land/r/nym-warren001/world/v1: 208765
// gno.land/r/nym-warren001/zreads: 14
