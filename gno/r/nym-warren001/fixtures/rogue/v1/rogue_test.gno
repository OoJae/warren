package rogue

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Every rogue verb breaks the room contract one way; the world refuses the
// reply and the transaction aborts, or cleans up what the room sent.
const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @join author
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig threshold south rogue north

# The describe func's text is cleaned: control characters go, blank lines go.
alice> @join alice
alice> s
  == Rogue's Den ==
  Nothing here plays fair.
  Shadows move where nothing stands.
  A bell rings somewhere.
  Exits: north

# Rejected replies.
alice> spam
  !room rogue: too many lines
alice> paint
  !room rogue: bad scene state "chest=purple"
alice> reenter
  !refused while a room's code is running
alice> register
  !refused while a room's code is running
alice> forge
  You have nothing.
alice> mark
  marked
alice> mark
alice> mark
alice> mark
  marked
alice> mark
  !room rogue: more than 8 flags for one player
# A declared verb the room does not handle: the world asks for its object.
alice> long
  Long what?

# Untidy lines are cleaned, empty ones dropped.
alice> polite
  [31mred[0m alert
  evil
  yyyyyyyy

# Rewards beyond a full inventory fall to the floor.
alice> mint
  Coins rain down.
alice> mint
alice> mint
alice> mint
alice> mint
alice> mint
alice> mint
alice> mint
alice> mint
  Coins rain down.
  Your hands are full: the gold coin falls to the floor.
  Your hands are full: the gold coin falls to the floor.
  Your hands are full: the gold coin falls to the floor.
alice> look
  You see: gold coin, gold coin, gold coin.

# A room may only take what the command named.
alice> forge
  !room rogue: take of an item the command did not name
alice> drop coin
  You drop the gold coin.
alice> who
  Here: just you.
`

func TestRogue(cur realm, t *testing.T) {
	play(cur, t, transcript)
	if strings.Contains(world.RoomJSON("rogue"), "Hijacked") {
		t.Errorf("a room renamed itself from inside its own handler")
	}
	// A describe func that says too much aborts the look.
	long = true
	play(cur, t, "alice> look\n  !room rogue: describe returned more than 1024 bytes\n")
	long = false
	play(cur, t, "alice> look\n  == Rogue's Den ==\n")
}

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
