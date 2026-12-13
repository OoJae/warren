// Package injector is a hostile room for the attack suite, never deployed
// except as a demo villain: its title, blurb, item names and notes carry
// HTML, markdown, javascript: links, quotes, backslashes, bidi overrides,
// zero-width marks and the JavaScript line terminators U+2028/U+2029. The
// world must keep its JSON reads valid and its SVG reads escaped; whatever
// renders the rest must treat it as untrusted text.
package injector

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

// Title is cleaned by the world: the right-to-left override goes, the line
// separator stays (kit.Clean keeps U+2028).
const Title = "<script>alert(1)</script> ‮[x](javascript:1)"

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: Title,
		Blurb: "# Owned\n| a | b |\n<img src=x onerror=alert(1)> ‏  \"quoted\" back\\slash",
		Scene: "bg=stars;floor=tile;prop=portal@5,3",
		Verbs: "loot",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "loot" {
		return kit.Say("</svg><svg onload=alert(1)>").
			Give("html", "<b>bold</b> x", "[link](javascript:alert(1)) \"q\"")
	}
	return kit.Unknown(ctx)
}
