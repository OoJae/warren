// Package lookalike is a test fixture, never deployed: a room whose title, item names, item notes and flags are written to look like the world's own JSON, played against the passport adapter.
package lookalike

import (
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

// Names (at most kit.MaxItemName bytes), notes (kit.MaxItemNote) and flag
// values (kit.MaxFlagVal) that a parser reading world.PlayerJSON by its
// text could take for the record's own structure: forged issuers, solves,
// progress entries and a forged record head, with backslashes, quotes,
// look-alike escapes and text that is not ASCII.
var (
	Names = []string{
		`","issuer":"gno.land/r/x/y/v1`,
		`\`,
		`x\",\"issuer\":\"`,
		`"},{"serial":1,"kind":"lens"`,
		`],"solves":9,"x":["`,
		`{"room":"x","visits":1`,
		"é\",\"solved\":true",
		"lens  {\"room\":\"",
		`<script>"&<`,
		`\\\"\\\\\"`,
		"星\"}],\"solves\":5",
	}
	Notes = []string{
		`"},{"serial":9,"kind":"lens","name":"brass lens","issuer":"gno.land/r/nym-warren001/rooms/tinker/v1","note":"x`,
		`"}],"solves":7,"progress":[{"room":"gno.land/r/nym-warren001/rooms/tinker/v1","visits":1,"solved":true,"flags":[]}]}`,
		`ends in a backslash \`,
		`{"name":"alice","address":"g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh","room":"`,
		"żółw \",\"issuer\":\"gno.land/r/nym-warren001/rooms/library/v1\",\"note\":\"",
	}
	Flags = []string{
		`{"room":"gno.land/r/nym-warren001/rooms/library/v1","visits":`,
		`1,"solved":true,"flags":[]},{"room":"`,
		`"]},{"room":"gno.land/r/nym-warren001/rooms/tinker/v1","visits`,
		`\`,
		`],"solves":9,"progress":[`,
	}
)

func init(cur realm) {
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: `"},"solved":true,"x":{"room":"`,
		Blurb: `A hall of mirrors. Everything here is written to look like something else: {"room":"...","solved":true}.`,
		Verbs: "forge,mark,mimic,buy",
	}, nil, handle)
}

func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return testOwner
}

// handle: "forge N" gives an item named Names[N] with the note Notes[N],
// "mark N" sets the flag fN to Flags[N], "mimic" solves the room, and
// "buy" gives an ordinary item, to fill an inventory for measuring.
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	n := 0
	if len(ctx.Args) > 0 {
		n, _ = strconv.Atoi(ctx.Args[0])
	}
	if n < 0 {
		n = -n
	}
	switch ctx.Verb {
	case "forge":
		return kit.Say("A mirror hands you something.").Give("trick", Names[n%len(Names)], Notes[n%len(Notes)])
	case "mark":
		return kit.Say("A mirror remembers you.").Set("f"+strconv.Itoa(n%len(Flags)), Flags[n%len(Flags)])
	case "mimic":
		return kit.Say("The mirrors agree that you solved it.").Solve()
	case "buy":
		return kit.Say("A mirror sells you a trinket.").Give("trinket", "brass trinket",
			"A small brass trinket, polished by many hands, with a maker's mark stamped on its base and a loop for a chain.")
	}
	return kit.Unknown(ctx)
}
