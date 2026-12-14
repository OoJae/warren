// The test is a package of its own (hatch_test), so it can act as the
// admin, who digs the Threshold's exits. Undercroft here is the stand-in
// at the real path (r/nym-warren001/fixtures/undercroft), never deployed.
package hatch_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	undercroft "gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft"
	world "gno.land/r/nym-warren001/world/v1"
)

// The owner digs the way back, and the stair below the hatch; in this test
// it leads back to the Threshold.
const shut = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig hatch south threshold
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig hatch down threshold

alice> @join alice
alice> n
  == The Hatch ==
  The hatch is shut.
alice> d
  The hatch is shut. Words are cut round its rim: read them.
alice> read rim
  Only feet that have walked Undercroft go down.
  gno.land/r/g1qxrget3ve4rcvg89m4cl39r5h6waxr5xy624ee/undercroft
alice> open hatch
  The hatch will not move. Undercroft has no record of this address.
alice> knock
  You knock on the hatch.
alice> open window
  You can't open that here.
`

// After alice enters Undercroft (from the same address), the hatch opens
// for her and stays open; bob, who has not been, is still refused.
const opened = `
alice> open hatch
  Undercroft remembers you, 0 steps taken. It swings open on a stair going down.
alice> open trapdoor
  The hatch is open for you already.
alice> look
  The hatch stands open for you on a stair going down.
alice> d
  == The Threshold ==

bob> @join bob
bob> n
  The hatch is shut.
bob> unlock hatch
  The hatch will not move.
bob> d
  The hatch is shut.
`

func TestHatch(cur realm, t *testing.T) {
	world.Dig(cross(cur), "threshold", "north", "hatch", "")
	play(cur, t, shut)
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("alice")))
	undercroft.Enter(cross(cur), "alice")
	play(cur, t, opened)

	// A record that has grown still opens the hatch, and the steps come
	// from the record.
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("carol")))
	undercroft.Enter(cross(cur), "carol")
	for i := 0; i < 12; i++ {
		undercroft.Walk(cross(cur), "You walk on, \"steps\":99 under your feet.")
	}
	world.Join(cross(cur), "carol")
	world.Do(cross(cur), "n")
	if out := world.Do(cross(cur), "open hatch"); !strings.Contains(out, "remembers you, 12 steps taken") {
		t.Errorf("carol: %s", out)
	}
}

// play is the kittest loop (kittest/v1/README.md).
func play(cur realm, t *testing.T, script string) {
	t.Helper()
	for _, s := range kittest.Parse(script) {
		testing.SetRealm(testing.NewUserRealm(kittest.Addr(s.Actor)))
		out := ""
		abort := revive(func() {
			switch s.Kind {
			case "join":
				out = world.Join(cross(cur), s.Command)
			case "dig":
				f := append(strings.Fields(s.Command), "")
				world.Dig(cross(cur), f[0], f[1], f[2], f[3])
			default:
				out = world.Do(cross(cur), s.Command)
			}
		})
		if diff := s.Check(out, abort); diff != "" {
			t.Fatal(diff)
		}
	}
}
