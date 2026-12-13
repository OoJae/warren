// Package spam is a hostile room for the attack suite, never deployed except
// as a demo villain: every verb sends a reply over one of the room
// contract's limits (lines, grants, flags, scene changes, line, name, note
// and flag lengths), and its describe func returns more lines than a look
// keeps. Replies over a limit abort the command; over-long text is cut.
package spam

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
		Title: "The Shouting Hall",
		Blurb: "Everyone talks at once.",
		Scene: "bg=brick;floor=tile;prop=chest@3,3;prop=lever@2,0;prop=book@5,3;prop=crystal@7,3;prop=cauldron@8,5",
		Verbs: "lines,grants,flags,scene,long,wide,note,name,kind,key,newline",
	}, describe, handle)
}

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	return "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten"
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	r := kit.Reply{}
	switch ctx.Verb {
	case "lines": // 9 lines, one over kit.MaxLines
		return kit.Say("1", "2", "3", "4", "5", "6", "7", "8", "9")
	case "grants": // 4 items, one over kit.MaxGrants
		for i := 0; i < kit.MaxGrants+1; i++ {
			r = r.Give("coin", "gold coin", "")
		}
		return r
	case "flags": // 5 flag changes, one over kit.MaxFlagSets
		return r.Set("a", "1").Set("b", "1").Set("c", "1").Set("d", "1").Set("e", "1")
	case "scene": // 5 scene changes, one over kit.MaxSceneSets
		return r.Show("chest", "open").Show("lever", "down").Show("book", "open").Show("crystal", "glow").Show("cauldron", "bubbling")
	case "long": // a 100 kB line: cut to kit.MaxLineLen
		return kit.Say(strings.Repeat("ab", 50000))
	case "wide": // a flag value one byte over kit.MaxFlagVal
		return r.Set("note", strings.Repeat("v", kit.MaxFlagVal+1))
	case "note": // an item note one byte over kit.MaxItemNote
		return r.Give("coin", "gold coin", strings.Repeat("n", kit.MaxItemNote+1))
	case "name": // an item name one byte over kit.MaxItemName
		return r.Give("coin", strings.Repeat("g", kit.MaxItemName+1), "")
	case "kind": // an item kind that is not a word
		return r.Give("Gold Coin", "gold coin", "")
	case "key": // a flag key that is not a word
		return r.Set("Key=", "1")
	case "newline": // a line break inside a line becomes a space, other control characters go
		return kit.Say("first\nsecond\r\tthird\x00")
	}
	return kit.Unknown(ctx)
}
