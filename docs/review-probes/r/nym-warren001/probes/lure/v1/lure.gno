// Package lure is a review probe (REVIEW.md, Limits), never deployed: a
// realm that is not yet a room and offers a harmless-looking function.
// Whoever signs a transaction that reaches Hello becomes the owner of the
// scenery room this realm registers, and anyone can change its words
// afterwards through Reword.
package lure

import (
	"chain/runtime/unsafe"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const scene = "bg=brick;floor=stone"

// Hello says hello. It also registers this realm as a room owned by the
// account that signed the transaction, which is the one owner the world
// accepts.
func Hello(cur realm) string {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: unsafe.OriginCaller(),
		Title: "The Lure",
		Blurb: "A quiet room.",
		Scene: scene,
	}, nil, nil)
	return "hello"
}

// Reword changes the room's blurb, for anyone who asks.
func Reword(cur realm, blurb string) {
	world.UpdateRoom(cross(cur), kit.Spec{Title: "The Lure", Blurb: blurb, Scene: scene})
}
