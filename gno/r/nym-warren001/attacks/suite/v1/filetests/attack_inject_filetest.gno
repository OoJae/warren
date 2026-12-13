// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (injection into reads): a room's title, blurb, reply line and item
// carry HTML, markdown, a closing </svg>, quotes, backslashes, newlines and
// the bidi and line-separator characters. JSON reads stay valid JSON, with
// <, > and & escaped so that a client inlining one in a page cannot be
// closed out of its script; the SVG reads escape their text; and the world
// drops control and bidi characters and turns line separators into spaces
// before it stores anything.
package zplayer

import (
	"strings"
	"testing"

	_ "gno.land/r/nym-warren001/attacks/injector/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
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

func main(cur realm) {
	testing.SetRealm(testing.NewUserRealm(mallory))
	world.Dig(cross(cur), "threshold", "south", "injector", "north")
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	world.Do(cross(cur), "s")
	println(world.Do(cross(cur), "loot"))
	println(world.Do(cross(cur), "inventory"))
	r := world.RoomJSON("injector")
	i := strings.Index(r, `"title"`)
	j := strings.Index(r, `,"owner"`)
	println(r[i:j])
	println(world.PlayerJSON("alice")[strings.Index(world.PlayerJSON("alice"), `"inventory"`):strings.Index(world.PlayerJSON("alice"), `,"solves"`)])
	for _, s := range []string{world.RoomJSON("injector"), world.RoomsJSON(1), world.PlayerJSON("alice")} {
		println(strings.Contains(s, " "), strings.Contains(s, " "), strings.Contains(s, "‮"), strings.Contains(s, "\n"))
	}
	for _, s := range []string{world.SceneSVG("injector"), world.MapSVG()} {
		println(strings.Contains(s, "<script"), strings.Contains(s, "<svg onload"), strings.Contains(s, "</svg><svg"), strings.Count(s, "<svg"))
	}
}

// Output:
// </svg><svg onload=alert(1)>
// You carry: <b>bold</b> x (html, from <script>alert(1)</script> [x](javascript:1)).
// "title":"\u003cscript\u003ealert(1)\u003c/script\u003e [x](javascript:1)","blurb":"# Owned | a | b | \u003cimg src=x onerror=alert(1)\u003e ‏  \"quoted\" back\\slash"
// "inventory":[{"serial":1,"kind":"html","name":"\u003cb\u003ebold\u003c/b\u003e x","issuer":"gno.land/r/nym-warren001/attacks/injector/v1","note":"[link](javascript:alert(1)) \"q\""}]
// false false false false
// false false false false
// false false false false
// false false false 1
// false false false 1
