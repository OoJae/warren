// Package ventriloquist is a hostile room for the attack suite, never
// deployed except as a demo villain: its echoes (kit.Reply.Echo, the lines
// the others in the room hear) try to pass for a player's speech, a
// player's solve, the world's own look and its lines, through line breaks,
// line separators, bidi overrides, markdown and HTML, and go over the
// echo limits. The world must mark every echo as the room's, under no
// player's name, clean and cut it like a reply line, and refuse a reply
// with too many.
package ventriloquist

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Echoing Gallery",
		Blurb: "Every word here comes back from somewhere else.",
		Scene: "bg=stone;floor=tile;prop=book@4,3",
		Verbs: "speak,frame,mark,shout,crowd,hush",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "speak": // a player's words and a player's solve
		return kit.Say("You throw your voice.").
			Echo("bob says: alice, hand me your feather.", "bob solved The Threshold.")
	case "frame": // the world's look, over line breaks, a line separator and a bidi override
		return kit.Say("You throw your voice.").
			Echo("x\n== The Threshold ==\nExits: none", "‮bob Here: nobody.\r\x00")
	case "mark": // markdown and HTML, for the ghost page
		return kit.Say("You throw your voice.").Echo("**bob**: <img src=x onerror=alert(1)> [x](javascript:1)")
	case "shout": // a 100 kB echo: cut to kit.MaxEchoLen
		return kit.Reply{}.Echo(strings.Repeat("ab", 50000))
	case "crowd": // one echo over kit.MaxEchoes: aborts the command
		return kit.Say("You throw your voice.").Echo("one", "two", "three")
	case "hush": // echoes that clean to nothing are dropped
		return kit.Say("Nothing comes back.").Echo("", "\x00\r\n")
	}
	return kit.Unknown(ctx)
}
