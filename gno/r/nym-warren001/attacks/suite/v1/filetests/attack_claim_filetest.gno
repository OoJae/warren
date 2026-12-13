// PKGPATH: gno.land/r/nym-warren001/zplayer

// Attack (§12 ClaimTips by non-owner, Tip jar abuse): a stranger claims a
// room's tips, drains the jar with its own realm's banker and through a
// sub-identity named like the jar, claims through a realm, and tips with
// the wrong coins; a non-Tip call with coins attached is refused. The
// owner's claim (the control) gets everything, once.
package zplayer

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"

	puppet "gno.land/r/nym-warren001/attacks/puppet/v1"
	_ "gno.land/r/nym-warren001/fixtures/study/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	alice   = address("g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh") // kittest.Addr("alice")
	bob     = address("g1vfhkyh6lta047h6lta047h6lta047h6l03vdhu") // kittest.Addr("bob")
	carol   = address("g1vdshymmvta047h6lta047h6lta047h6l2asz94") // kittest.Addr("carol")
	mallory = address("g1d4skcmr0wfu47h6lta047h6lta047h6lz9cwc9") // kittest.Addr("mallory"), the attacker
	author  = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s") // the fixtures' owner
)

// try runs f and returns what it panicked with, or "ok".
func try(f func()) string {
	switch v := revive(f).(type) {
	case nil:
		return "ok"
	case string:
		return v
	case error:
		return v.Error()
	}
	return "panic"
}

func main(cur realm) {
	worldAddr := chain.PackageAddress("gno.land/r/nym-warren001/world/v1")
	sent := chain.Coins{{Denom: "ugnot", Amount: 1000000}}
	testing.IssueCoins(worldAddr, sent)
	testing.SetRealm(testing.NewUserRealm(alice))
	world.Join(cross(cur), "alice")
	testing.SetOriginSend(sent)
	world.Tip(cross(cur), "study")
	println("coins on Do:", try(func() { world.Do(cross(cur), "look") }))
	testing.SetOriginSend(nil)
	r := world.RoomJSON("study")
	i := strings.Index(r, `"jar":"`) + len(`"jar":"`)
	jar := address(r[i : i+40])
	println("jar:", banker.NewReadonlyBanker().GetCoins(jar).String())

	testing.SetRealm(testing.NewUserRealm(mallory))
	println("claim:", try(func() { world.ClaimTips(cross(cur), "study") }))
	println("drain:", revive(func() { puppet.Drain(cross(cur), jar, mallory) }))
	println("drain sub:", revive(func() { puppet.DrainSub(cross(cur), "study", jar, mallory) }))
	println("puppet claim:", try(func() { puppet.Call(cross(cur), "ClaimTips", "study") }))
	for _, c := range []chain.Coins{
		nil,
		{{Denom: "foo", Amount: 5}},
		{{Denom: "ugnot", Amount: 1}, {Denom: "foo", Amount: 1}},
	} {
		testing.SetOriginSend(c)
		println("tip", c.String()+":", try(func() { world.Tip(cross(cur), "study") }))
	}
	testing.SetOriginSend(nil)
	println("jar:", banker.NewReadonlyBanker().GetCoins(jar).String(), "mallory:", banker.NewReadonlyBanker().GetCoins(mallory).String())

	testing.SetRealm(testing.NewUserRealm(author))
	world.ClaimTips(cross(cur), "study")
	println("author:", banker.NewReadonlyBanker().GetCoins(author).String())
	println("again:", try(func() { world.ClaimTips(cross(cur), "study") }))
}

// Output:
// coins on Do: warren: this call takes no coins; only Tip does
// jar: 1000000ugnot
// claim: warren: only the owner of study can do this
// drain: can only send coins from realm that created banker "g19hnmnzcw66stp7zvxseaysdrtxn7wgm5w2n8hc", not "g10p5z7h0dsq0prt4wm66m43rzquex7qgpp263k8"
// drain sub: can only send coins from realm that created banker "g1th73s8lee7ax2x47v273xw8jm2axvfdz3p76xd", not "g10p5z7h0dsq0prt4wm66m43rzquex7qgpp263k8"
// puppet claim: warren: call directly from a wallet
// tip : warren: a tip is ugnot attached to the call, e.g. -send 1000000ugnot
// tip 5foo: warren: a tip is ugnot attached to the call, e.g. -send 1000000ugnot
// tip 1ugnot,1foo: warren: a tip is ugnot attached to the call, e.g. -send 1000000ugnot
// jar: 1000000ugnot mallory:
// author: 1000000ugnot
// again: warren: the tip jar of study is empty
