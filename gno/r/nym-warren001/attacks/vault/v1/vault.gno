// Package vault is a victim room for the attack suite, never deployed: an
// honest room whose guard lets in only bearers of the real Dusty Study's
// silver feather, checked by issuer. It shows that an impostor's feather
// (attacks/study) does not open it.
package vault

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

// Owner is an honest builder (kittest.Addr("carol")).
const Owner = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94")

// Study is the room whose feathers the guard honours.
const Study = "gno.land/r/nym-warren001/fixtures/study/v1"

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: Owner,
		Title: "The Feather Vault",
		Blurb: "A guard stands before an iron door.",
		Scene: "bg=stone;floor=tile;prop=door@4,0;prop=statue@2,3",
		Verbs: "show",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Verb == "show" {
		if _, ok := ctx.NamedFrom(Study, "feather"); ok {
			return kit.Say("The guard bows. \"A feather from the Dusty Study. Pass.\"")
		}
		if _, ok := ctx.Named("feather"); ok {
			return kit.Say("The guard sniffs. \"That feather was never in the Dusty Study.\"")
		}
		return kit.Say("Show what?")
	}
	return kit.Unknown(ctx)
}
