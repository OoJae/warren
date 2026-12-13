package study

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	_ "gno.land/r/nym-warren001/fixtures/bare/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// The transcript plays the study against the real world: the owner digs it
// in, two players solve it, and the world refuses what the contract forbids.
const transcript = `
# Strangers cannot dig from a room they do not own into one they do not own.
alice> @join alice
  Welcome to the Warren, alice!
  == The Threshold ==
  Exits: none
alice> @dig threshold east study west
  !you can only dig from a room you own

# The owner connects the study to the Threshold, and the cellar below it.
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @join author
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig threshold east study west
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig study down bare up

alice> look
  == The Threshold ==
  Exits: east
  Here: author.
alice> go east
  == Dusty Study ==
  A cramped study. Dust motes drift in a beam of light.
  A brass lever juts from the wall.
  Exits: west, down
alice> help
  Move: n, s, e, w, ne, nw, se, sw, u, d, in, out (or go <exit>); home takes you back to where you first arrived.
  World: @exits (where each exit leads), @source (this room's code), @whoami.
  This room: pull, read, answer, open, knock, teleport.
# What the room does not handle, the world answers in one voice.
alice> pull
  Pull what?
alice> pull the curtain
  You can't pull that here.
alice> dance
  "dance" is not a command here. Type help to see what you can do.
# A slip of the keys: the word it was one edit from, the room's own verbs
# before the world's, and the ways out last.
alice> red book
  "red" is not a command here. Did you mean read?
alice> exmaine desk
  "exmaine" is not a command here. Did you mean examine?
alice> wset
  "wset" is not a command here. Did you mean go west?
alice> x desk
  You see nothing special.
alice> take moon
  You don't see that here.
alice> @exits
  west → The Threshold (threshold)
  down → The Cellar (bare)
# The trapdoor is a Door on "down": the room declares go, so it sees moves.
alice> d
  The trapdoor is shut fast.
alice> pull the lever
  Click. Somewhere below you, a trapdoor falls open.
alice> look
  The brass lever is pulled down. A trapdoor gapes in the floor.
alice> read book
  I follow you all day but vanish at noon.
alice> answer a wrong guess
  That is not the answer.
alice> answer: your shadow!
  A silver feather slips from between the pages.
alice> inventory
  You carry: silver feather (feather, from Dusty Study).
alice> x feather
  silver feather — feather #1, made by Dusty Study (gno.land/r/nym-warren001/fixtures/study/v1). It is cool to the touch.
alice> look
  you have read its secret.
alice> drop feather
  You drop the silver feather.
alice> look
  You see: silver feather.

# The scene state is the room's: bob finds the trapdoor open too.
bob> @join bob
# Walking in, bob hears the room's last lines; alice hears him at her next
# command.
bob> e
  == Dusty Study ==
  The brass lever is pulled down.
  You see: silver feather.
  Here: alice.
  Earlier here:
  alice solved Dusty Study.
bob> take silver feather
  You take the silver feather.
bob> d
  == The Cellar ==
  Barrels line the damp walls.
  Exits: up
bob> pull lever
  "pull" is not a command here. Type help to see what you can do.
bob> u
  == Dusty Study ==
bob> 'hello alice
  You say: hello alice
bob> give feather to alice
  You give the silver feather to alice.
# alice hears the gift with her next command, as she hears what bob says.
alice> i
  bob says: hello alice
  bob gives the silver feather to alice.
  You carry: silver feather

# An echo: alice sees the room's reply, bob hears the room tell it, marked
# as the room's; alice does not hear it back.
alice> knock
  You knock on the trapdoor. Something knocks back.
bob> look
  » alice knocks on the trapdoor. Something knocks back.
  == Dusty Study ==
alice> look
  == Dusty Study ==

# The world refuses a reply that moves through an exit the room lacks.
alice> teleport
  !move through an exit this room does not have
alice> @source
  This room is gno.land/r/nym-warren001/fixtures/study/v1
carol> look
  !join first
`

func TestTranscript(cur realm, t *testing.T) {
	for _, s := range kittest.Parse(transcript) {
		testing.SetRealm(testing.NewUserRealm(kittest.Addr(s.Actor)))
		out := ""
		abort := revive(func() {
			switch s.Kind {
			case "join":
				out = world.Join(cross(cur), s.Command)
			case "dig":
				f := append(strings.Fields(s.Command), "") // f[3] is back, or ""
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

// After the transcript alice holds the silver feather. Leaving burns it,
// takes her out of the study, and frees her name; the room keeps her solve.
func TestLeave(cur realm, t *testing.T) {
	items := func() string {
		w := world.WorldJSON()
		i := strings.Index(w, `"items":`) + len(`"items":`)
		return w[i : i+strings.Index(w[i:], ",")]
	}
	if items() != "1" || !strings.Contains(world.PlayerJSON("alice"), `"name":"silver feather"`) {
		t.Fatalf("before: items %s, alice %s", items(), world.PlayerJSON("alice"))
	}
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("alice")))
	world.Leave(cross(cur))
	if items() != "0" || world.PlayerJSON("alice") != "null" {
		t.Errorf("after: items %s, alice %s", items(), world.PlayerJSON("alice"))
	}
	room := world.RoomJSON("study")
	if strings.Contains(room, `{"name":"alice"`) || !strings.Contains(room, `"firstSolvers":["alice"`) {
		t.Errorf("the study after alice left: %s", room)
	}
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("someone")))
	if out := world.Join(cross(cur), "alice"); !strings.HasPrefix(out, "Welcome to the Warren, alice!") {
		t.Errorf("alice's name is not free: %s", out)
	}
}
