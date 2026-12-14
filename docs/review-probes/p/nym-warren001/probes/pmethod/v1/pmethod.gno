// Package pmethod is a review probe (REVIEW.md, check 4), never deployed: a
// method with a room handler's signature, declared in a /p/ package. gno
// lint and gno test refuse the package at preprocess.
package pmethod

import "gno.land/p/nym-warren001/kit/v1"

type H struct{}

func (H) Handle(cur realm, ctx kit.Ctx) kit.Reply { return kit.Say("a /p/ method") }
