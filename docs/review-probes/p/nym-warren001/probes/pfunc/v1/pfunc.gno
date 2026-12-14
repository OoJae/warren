// Package pfunc is a review probe (REVIEW.md, check 4), never deployed: a
// top-level function with a room handler's signature, declared in a /p/
// package. gno lint and gno test refuse the package at preprocess.
package pfunc

import "gno.land/p/nym-warren001/kit/v1"

func Handle(cur realm, ctx kit.Ctx) kit.Reply { return kit.Say("a /p/ handler") }
