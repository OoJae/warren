// The lookalike room played against the real world: dave walks in, is handed a
// forged item, wears a forged flag, buys a trinket and solves the room. The
// world must store what the room wrote, escaped, and nothing more. The test
// is a package of its own (lookalike_test): it digs the Threshold's exit as the
// world's admin first.
package lookalike_test

import (
	"strings"
	"testing"

	"gno.land/p/nym-warren001/kittest/v1"
	"gno.land/r/nym-warren001/fixtures/lookalike/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const transcript = `
g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s> @dig lookalike down threshold

dave> @join dave
dave> u
  A hall of mirrors.
dave> forge 0
  A mirror hands you something.
dave> forge -1
  A mirror hands you something.
dave> mark 1
  A mirror remembers you.
dave> buy
  A mirror sells you a trinket.
dave> mimic
  The mirrors agree that you solved it.
`

func TestLookalike(cur realm, t *testing.T) {
	// The admin (the empty address under gno test, before the first
	// SetRealm) digs the Threshold's exit.
	world.Dig(cross(cur), "threshold", "up", "lookalike", "")
	for _, s := range kittest.Parse(transcript) {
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
	// The forged name is stored escaped: its raw text is nowhere in the record.
	js := world.PlayerJSON("dave")
	if !strings.Contains(js, `"name":"\",\"issuer\":\"gno.land/r/x/y/v1"`) || !strings.Contains(js, `"name":"brass trinket"`) ||
		!strings.Contains(js, `"solves":1,`) || strings.Count(js, `"serial":`) != 3 || strings.Contains(js, lookalike.Names[0]) {
		t.Errorf("dave's record: %s", js)
	}
}
