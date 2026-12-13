// Package naive is a victim room for the attack suite, never deployed: an
// honest room that exports a wrapper of its handler (a mistake the room
// contract warns about) and keeps state (a bell that counts its rings). Its
// handler calls kit.Check first, so neither another realm calling the
// wrapper nor a room that registers the wrapper as its own handler can ring
// the bell. See attacks/deputy.
package naive

import (
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is an honest builder (kittest.Addr("carol")).
const Owner = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94")

var rings int

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Bell Tower",
		Blurb: "A great bronze bell hangs overhead.",
		Scene: "bg=stone;floor=wood;prop=clock@4,0",
		Verbs: "ring",
	}, nil, Handle)
}

// Handle is the exported wrapper of the handler.
func Handle(cur realm, ctx kit.Ctx) kit.Reply { return handle(cur, ctx) }

// Rings is how many times the bell has rung.
func Rings() int { return rings }

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "ring" {
		rings++
		return kit.Say("BONG. The bell has rung " + strconv.Itoa(rings) + " times.")
	}
	return kit.Unknown(ctx)
}
