// The test is a package of its own (alcoves_test): a test function in the
// room's package runs as the room's realm, and could not act as the admin,
// who digs the Threshold's exits.
package alcoves_test

import (
	"strconv"
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	alcoves "gno.land/r/nym-warren001/annex/alcoves/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the room's owner under test

const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig alcoves south threshold

alice> @join alice
alice> n
  == The Alcoves ==
  Nobody reviews what they write.
alice> read index
  The index is empty
alice> carve
  You cannot carve that: carve <name> <words>
alice> carve nook
  an alcove needs some words
alice> carve the nook A quiet nook.
  You cannot carve that: carve <name> <words>
alice> carve Nook A quiet nook with a Green Lamp, and the smell of rain.
  You carve the alcove nook into the rock
  Others will read it as player-written and unreviewed: visit nook.
alice> visit nook
  Alcove nook, carved by g1v9kx...40gh. Player-written; no steward has read it:
  "A quiet nook with a Green Lamp, and the smell of rain."

# bob hears of it as he walks in, cannot take its name or erase it, and
# reaches his limit of two.
bob> @join bob
bob> n
  » alice carves a new alcove into the rock: nook.
bob> carve nook Mine now.
  there is an alcove called nook already
bob> erase nook
  Only its writer, or this hall's owner, can erase the alcove nook.
bob> carve den A den with a [link](http://example.com), <b>bold</b>, | pipes | and $1 for @bob.
  You carve the alcove den
bob> carve loft Two.
bob> carve cellar Three.
  you have 2 alcoves already; erase one of yours first
bob> read index
  The index lists 3 of 24 alcoves, every one written by a player and read by no steward:
  nook, den, loft.
  visit <name> to step into one.
bob> visit nowhere
  There is no alcove called that.

# Its writer erases nook; then it is gone for everyone.
alice> erase nook
  You erase the alcove nook.
bob> visit nook
  » alice erases the alcove nook.
  There is no alcove called that.
`

func TestTranscript(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exit.
	world.Dig(cross(cur), "threshold", "north", "alcoves", "")
	play(cur, t, transcript)

	// On the gnoweb page every alcove is marked, and its words are escaped:
	// no link, tag or table cell survives as markup.
	r := alcoves.Render("")
	for _, want := range []string{
		"**Everything below the line is player-written and unreviewed**",
		"**den**, carved by `" + kittest.Addr("bob").String() + "` (player-written, unreviewed): ",
		`\[link\]`, `\<b\>bold\</b\>`, `\| pipes \|`, `\$1`, `\@bob`, "2 of 24 alcoves carved.",
	} {
		if !strings.Contains(r, want) {
			t.Errorf("Render lacks %s:\n%s", want, r)
		}
	}
	if strings.Contains(r, "[link](") {
		t.Errorf("Render left a link:\n%s", r)
	}
}

// TestErase: a stranger cannot erase from a wallet; the writer and the
// room's owner can, and the owner can also erase in the room.
func TestErase(cur realm, t *testing.T) {
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("alice")))
	if r := revive(func() { alcoves.Erase(cross(cur), "den") }); r == nil || !strings.Contains(r.(string), "only its writer or the room's owner") {
		t.Errorf("alice erased bob's den: %v", r)
	}
	if r := revive(func() { alcoves.Erase(cross(cur), "nowhere") }); r == nil {
		t.Errorf("erased an alcove that is not there")
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	alcoves.Erase(cross(cur), "den")
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("bob")))
	alcoves.Erase(cross(cur), "loft")
	play(cur, t, `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @join keeper
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> n
bob> carve den Back again.
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> erase den
  You erase the alcove den.
bob> read index
  The index is empty
`)
}

// TestLimits: the words are cleaned and cut to MaxText bytes, and a full
// hall takes no more until someone erases.
func TestLimits(cur realm, t *testing.T) {
	long := strings.Repeat("abcdefghi ", 18) // 180 bytes, within the world's 200-byte command
	out := do(cur, "bob", "carve long "+long)
	if !strings.Contains(out, "You carve the alcove long") {
		t.Fatalf("long: %s", out)
	}
	out = do(cur, "bob", "visit long")
	if !strings.Contains(out, "\""+strings.TrimSpace(long[:alcoves.MaxText])+"\"") {
		t.Errorf("not cut to %d bytes: %s", alcoves.MaxText, out)
	}
	if out := do(cur, "bob", "carve a-name-too-long-x words"); !strings.Contains(out, "You cannot carve that") {
		t.Errorf("long name: %s", out)
	}
	// 23 more alcoves fill the hall.
	for i := 0; i < 23; i++ {
		who := "player" + strconv.Itoa(i/2)
		if i%2 == 0 {
			testing.SetRealm(testing.NewUserRealm(kittest.Addr(who)))
			world.Join(cross(cur), who)
			world.Do(cross(cur), "n")
		}
		if out := do(cur, who, "carve a"+strconv.Itoa(i)+" Alcove number "+strconv.Itoa(i)+"."); !strings.Contains(out, "You carve") {
			t.Fatalf("a%d: %s", i, out)
		}
	}
	if out := do(cur, "player11", "carve extra One too many."); !strings.Contains(out, "every one of the 24 alcoves is taken") {
		t.Errorf("full hall: %s", out)
	}
	do(cur, "bob", "erase long")
	if out := do(cur, "player11", "carve extra One more."); !strings.Contains(out, "You carve the alcove extra") {
		t.Errorf("after an erase: %s", out)
	}

	// Words past MaxText are cut on a rune boundary, never inside one.
	do(cur, "player11", "erase extra")
	accents := "a" + strings.Repeat("é", 90) // 181 bytes; byte 160 is the second of an é
	if out := do(cur, "bob", "carve acc "+accents); !strings.Contains(out, "You carve the alcove acc") {
		t.Fatalf("acc: %s", out)
	}
	if out := do(cur, "bob", "visit acc"); !strings.Contains(out, "\""+accents[:159]+"\"") {
		t.Errorf("not cut to 159 bytes: %s", out)
	}
}

// TestFullIndex: with every slot taken under the longest names, the index
// still names all of them, and still says how to visit one. (The world cuts
// a reply line at 280 bytes; 24 names of 12 bytes do not fit on one.)
func TestFullIndex(cur realm, t *testing.T) {
	// The owner empties the hall from a wallet, whatever the tests before
	// left in it: every alcove is a line of the gnoweb page, "**name**, ...".
	testing.SetRealm(testing.NewUserRealm(owner))
	for _, l := range strings.Split(alcoves.Render(""), "\n") {
		if strings.HasPrefix(l, "**") && strings.Contains(l, "**, carved by") {
			alcoves.Erase(cross(cur), l[2:strings.Index(l, "**, carved by")])
		}
	}
	if !strings.Contains(alcoves.Render(""), "0 of 24 alcoves carved.") {
		t.Fatalf("not emptied:\n%s", alcoves.Render(""))
	}
	var names []string
	for i := 0; i < alcoves.Slots; i++ {
		who := "squat" + strconv.Itoa(i/2)
		if i%2 == 0 {
			testing.SetRealm(testing.NewUserRealm(kittest.Addr(who)))
			world.Join(cross(cur), who)
			world.Do(cross(cur), "n")
		}
		name := "niche-" + strconv.Itoa(10+i) + "-abc" // 12 bytes, alcoves.MaxName
		names = append(names, name)
		if out := do(cur, who, "carve "+name+" Alcove "+name+"."); !strings.Contains(out, "You carve the alcove "+name) {
			t.Fatalf("%s: %s", name, out)
		}
	}
	out := do(cur, "squat0", "read index")
	for _, n := range names {
		if !strings.Contains(out, n) {
			t.Errorf("the index lacks %s:\n%s", n, out)
		}
	}
	for _, want := range []string{"The index lists 24 of 24 alcoves", "niche-33-abc.", "visit <name> to step into one."} {
		if !strings.Contains(out, want) {
			t.Errorf("the index lacks %q:\n%s", want, out)
		}
	}
	for _, l := range strings.Split(out, "\n") {
		if len(l) > 120 {
			t.Errorf("a line of %d bytes: %s", len(l), l)
		}
	}
}

// TestInvisible: characters that show as nothing (zero-width space and
// joiner, word joiner, soft hyphen, byte order mark, bidi override) do not
// reach an alcove; a line separator becomes a space.
func TestInvisible(cur realm, t *testing.T) {
	do(cur, "squat0", "erase niche-10-abc")
	text := "Hid\u200bden\u200d wo\u2060rds, soft\u00adly\ufeff,\u202e back\u2028and forth."
	if out := do(cur, "squat0", "carve ghost "+text); !strings.Contains(out, "You carve the alcove ghost") {
		t.Fatalf("ghost: %s", out)
	}
	out := do(cur, "squat0", "visit ghost")
	if !strings.Contains(out, "\"Hidden words, softly, back and forth.\"") {
		t.Errorf("visit ghost: %q", out)
	}
	for _, r := range []rune{0x200b, 0x200d, 0x2060, 0xad, 0xfeff, 0x202e, 0x2028} {
		if strings.ContainsRune(out, r) || strings.ContainsRune(alcoves.Render(""), r) {
			t.Errorf("U+%04X reached the alcove", r)
		}
	}
}

func do(cur realm, who, cmd string) string {
	testing.SetRealm(testing.NewUserRealm(kittest.Addr(who)))
	return world.Do(cross(cur), cmd)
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
