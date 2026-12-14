package mural_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	mural "gno.land/r/nym-warren001/annex/mural/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// The owner digs a way in; alice and bob paint, each waits for the brush,
// and both see the other's tile.
const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig threshold northeast mural southwest
alice> @join alice
alice> ne
  == The Mural ==
  32 tiles wide and 7 high
alice> help
  This room: paint.
alice> examine pots
  r red, o orange, y yellow
alice> paint
  Paint where, and what colour?
alice> paint 33 1 r
  Paint where, and what colour?
alice> paint 1 8 r
  Paint where, and what colour?
alice> paint 1 1 z
  Paint where, and what colour?
alice> paint one 1 r
  Paint where, and what colour?
alice> paint 1 1 r
  You paint tile 1,1 red.
alice> paint 2 1 b
  Your brush is still wet. Wait 16 more blocks.
bob> @join bob
bob> ne
bob> paint 32 7 k
  You paint tile 32,7 black.
bob> x mural
  Columns 1 to 32
  r...............................
  ...............................k
alice> examine wall
  r...............................
`

func TestTranscript(cur realm, t *testing.T) {
	play(cur, t, transcript)

	// After the cooldown alice paints again; the same colour twice is no
	// paint at all, and costs her no cooldown.
	testing.SkipHeights(mural.Cooldown)
	play(cur, t, `
alice> paint 2 1 b
  You paint tile 2,1 blue.
`)
	testing.SkipHeights(mural.Cooldown)
	play(cur, t, `
alice> paint 2 1 b
  That tile is blue already.
alice> paint 2 1 x
  You paint tile 2,1 bare.
`)
	if p := mural.Pixels(); !strings.HasPrefix(p, "r...") || strings.Count(p, "\n") != mural.High-1 || len(p) != mural.Wide*mural.High+mural.High-1 {
		t.Errorf("Pixels:\n%s", p)
	}
	r := mural.Render("")
	for _, want := range []string{"# The Mural", "data:image/svg+xml;charset=utf-8,%3Csvg", "crimson", "black", "r..............................."} {
		if !strings.Contains(r, want) {
			t.Errorf("Render lacks %q:\n%s", want, r)
		}
	}
}

// TestRepaint: only the owner, from a wallet, repaints, and only inside the
// wall.
func TestRepaint(cur realm, t *testing.T) {
	owner := address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")
	testing.SetRealm(testing.NewUserRealm(kittest.Addr("bob")))
	if r := revive(func() { mural.Repaint(cross(cur), 1, 1, "xxx") }); r == nil || !strings.Contains(r.(string), "only the room's owner") {
		t.Errorf("bob repainted: %v", r)
	}
	testing.SetRealm(testing.NewUserRealm(owner))
	for _, c := range []struct {
		x, y    int
		colours string
	}{{0, 1, "r"}, {1, 0, "r"}, {1, 8, "r"}, {30, 1, "rrrr"}, {1, 1, ""}, {1, 1, "rz"}} {
		if r := revive(func() { mural.Repaint(cross(cur), c.x, c.y, c.colours) }); r == nil {
			t.Errorf("Repaint(%d, %d, %q) was not refused", c.x, c.y, c.colours)
		}
	}
	// bob's black tile at 32,7 is scraped bare: x is stored as a dot.
	mural.Repaint(cross(cur), 29, 7, "gggx")
	if p := mural.Pixels(); !strings.HasSuffix(p, "\n"+strings.Repeat(".", 28)+"ggg.") {
		t.Errorf("after Repaint:\n%s", p)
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
