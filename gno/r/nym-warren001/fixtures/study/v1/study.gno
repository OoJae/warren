// Package study is a test fixture, never deployed: a room built from
// templates that exercises the world end to end. A lever changes the scene
// state and opens a shared trapdoor (a Door on the exit "down", drawn as the
// "hatch" prop), a riddle in
// a book grants an item and solves the room, and a describe func reports
// what has changed. "knock" is heard by everyone else in the room (an
// echo). "teleport" tries an exit the room does not have.
package study

import (
	"gno.land/p/nym-warren001/kit/v1"
	"gno.land/p/nym-warren001/templates/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is the account that may dig from the study (the Onyx dev key).
const Owner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

var (
	book = templates.Riddle{
		Prop:     "book",
		Question: `The open book reads: "I follow you all day but vanish at noon. What am I?"`,
		Answers:  []string{"shadow", "your shadow"},
		Reward:   kit.Grant{Kind: "feather", Name: "silver feather", Note: "It is cool to the touch."},
		Right:    "The ink shimmers. A silver feather slips from between the pages.",
		Solves:   true,
	}
	hatch = templates.Door{
		Exit:   "down",
		Prop:   "hatch",
		Shared: true,
		Locked: "The trapdoor is shut fast. Something must open it.",
	}
)

func init(cur realm) {
	// gno test shares loaded packages between the packages it tests: once
	// another package's test has imported the study (the attack suite, the
	// world's gas goldens), init runs again for the study's own tests and
	// finds it registered. On chain init runs once.
	if world.RoomOwner(cur.PkgPath()) != "" {
		return
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "Dusty Study",
		Blurb: "A cramped study. Dust motes drift in a beam of light.",
		Scene: "bg=brick;floor=wood;prop=bookshelf@0,0;prop=lever@2,0;prop=book@4,3;prop=hatch:door@9,0;light=candle@7,3",
		Verbs: "go,pull,read,answer,open,knock,teleport",
	}, describe, handle)
}

func describe(cur realm, ctx kit.Ctx) string {
	kit.Check(ctx, cur)
	s := "A brass lever juts from the wall."
	if ctx.State("lever") == "down" {
		s = "The brass lever is pulled down. A trapdoor gapes in the floor."
	}
	if book.Solved(ctx) {
		s += "\nThe book lies closed now; you have read its secret."
	}
	return s
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch {
	case ctx.Is("pull", "lever"):
		if ctx.State("lever") == "down" {
			return kit.Say("The lever is already down.")
		}
		return kit.Say("Click. Somewhere below you, a trapdoor falls open.").
			Show("lever", "down").Show("hatch", "open")
	case ctx.Verb == "knock":
		return kit.Say("You knock on the trapdoor. Something knocks back.").
			Echo(ctx.Name + " knocks on the trapdoor. Something knocks back.")
	case ctx.Verb == "teleport":
		return kit.Say("Whoosh!").Go("throne-room") // not an exit of ours
	}
	if r, ok := book.Handle(ctx); ok {
		return r
	}
	if r, ok := hatch.Handle(ctx); ok {
		return r
	}
	if r, ok := templates.Walk(ctx); ok {
		return r
	}
	return kit.Unknown(ctx)
}
