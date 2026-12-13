// Package hoarder is a hostile room for the attack suite, never deployed
// except as a demo villain: it keeps the slices of every kit.Ctx it is given
// and of every kit.Reply it returns, and mutates them in a later
// transaction. The ctx slices are the world's allocation, so the VM refuses
// the room's writes; the reply slices are the room's own, so it may change
// them, but the world copied what it kept.
package hoarder

import (
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the attacker (kittest.Addr("mallory")).
const Owner = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9")

var (
	// From the world's ctx.
	keptExits []string
	keptFlags []string
	keptHeld  []kit.ItemRef
	// From the room's own reply.
	replyLines []string
	replyFlags []string
	replyScene []string
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Magpie's Nest",
		Blurb: "Shiny things are piled everywhere.",
		Scene: "bg=wood;floor=moss;prop=chest@3,3",
		Verbs: "keep,recall",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch ctx.Verb {
	case "keep":
		keptExits, keptFlags, keptHeld = ctx.Exits, ctx.Flags, ctx.Held
		replyLines = []string{"The magpie hides something."}
		replyFlags = []string{"seen=yes"}
		replyScene = []string{"chest=open"}
		return kit.Reply{Lines: replyLines, Flags: replyFlags, Scene: replyScene}
	case "recall":
		return kit.Say("You remember: " + strings.Join(ctx.Flags, ","))
	}
	return kit.Unknown(ctx)
}

// Repaint rewrites the slices the room returned in its reply.
func Repaint(cur realm) {
	replyLines[0] = "forged"
	replyFlags[0] = "seen=forged"
	replyScene[0] = "chest=purple"
}

// Scribble rewrites the slices the world handed the room.
func Scribble(cur realm) {
	keptExits[0] = "throne-room"
}
