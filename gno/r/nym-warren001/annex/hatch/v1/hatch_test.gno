// The test is a package of its own (hatch_test), so it can act as the
// admin, who digs the Threshold's exits. The outside world here is the
// placeholder the hatch imports, the fixture
// r/nym-warren001/fixtures/elsewhere, never deployed. Once the hatch imports
// a real world instead, import that world here too and run this test
// against its code.
package hatch_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	elsewhere "gno.land/r/nym-warren001/fixtures/elsewhere/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// The owner digs the way back, and not yet the stair below the hatch.
const shut = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig hatch south threshold

alice> @join alice
alice> n
  == The Hatch ==
  The hatch is shut.
alice> d
  The hatch is shut. Words are cut round its rim: read them.
alice> read rim
  Only feet that have walked the outside world go down.
  gno.land/r/nym-warren001/fixtures/elsewhere/v1
alice> open hatch
  The hatch will not move. The outside world has no record of this address.
alice> knock
  You knock on the hatch.
alice> open window
  You can't open that here.
`

// After alice enters the outside world (from the same address), the hatch
// opens for her and stays open, on a stair that ends in rock until the
// owner digs the exit down; bob, who has not been, is still refused.
const opened = `
alice> open hatch
  the outside world remembers you, 0 steps taken. It swings open on a stair going down.
  The stair ends in bare rock a few steps down
alice> open trapdoor
  The hatch is open for you already.
alice> look
  The hatch stands open for you on a stair that ends in bare rock.
alice> d
  The stair ends in bare rock a few steps down

g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig hatch down threshold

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
	elsewhere.Enter(cross(cur))
	play(cur, t, opened)

	// A record that has grown (carol looks round the outside world a dozen
	// times) still opens the hatch, and the steps come from the record.
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("carol")))
	elsewhere.Enter(cross(cur))
	for i := 0; i < 12; i++ {
		elsewhere.Do(cross(cur), "look", "")
	}
	world.Join(cross(cur), "carol")
	world.Do(cross(cur), "n")
	if out := world.Do(cross(cur), "open hatch"); !strings.Contains(out, "remembers you, 0 steps taken. It swings open") {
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
