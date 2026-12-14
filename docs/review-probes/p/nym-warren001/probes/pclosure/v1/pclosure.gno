// Package pclosure is a review probe (REVIEW.md, check 4), never deployed:
// a closure with a room handler's signature, declared in a /p/ package.
// gno lint and gno test refuse the package at preprocess.
package pclosure

import "gno.land/p/nym-warren001/kit/v1"

var Handle = func(cur realm, ctx kit.Ctx) kit.Reply { return kit.Say("a /p/ closure") }
