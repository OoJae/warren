// Package bounty is the Strongbox, a room that pays a small prize in ugnot, from its own realm, to the first five players who open it.
package bounty

// Read this before deploying, funding or listing it.
//
// The prize is small on purpose: 0.1 GNOT to each of the first five
// players to open the strongbox, 0.5 GNOT in all. Opening it takes a star
// chart from the Observatory (the end of the Star Chart quest, whose fees
// came to 0.26 GNOT when it was played on Onyx) and a combination that is
// different for every player: templates.Code(this room's path, their
// address, 4). The plate in the room shows each player their combination
// hidden behind their own star's bearing. Any program can compute the code
// from the public source, so the code keeps no script out, and copying
// another winner's answer from the chain does not work either: it is not
// yours. What keeps the prize from being farmed is the quest, whose fees
// are more than the prize. Each address is paid once, and each chart opens
// the box once; but addresses are not people. One person can hold many
// addresses, and nothing here can tell.
//
// What a winner clears. The command that opens the box is a transaction
// like any other, and its signer pays its fee and storage deposit out of
// their own balance. So that the prize is more than that, the payout asks
// the world to store as little as it can: one line in the room's log (the
// echo the others hear). It does not mark the room solved, which would
// store about 430 more bytes, nor show the chest open (about 390, for the
// first winner); with both, the deposit and the fee came to more than the
// prize. The plate says what is left of the prize, and docs/annex.md gives
// the measured figures.
//
// The money. The room's owner funds it with Fund (coins attached to the
// call, as with the world's Tip). It pays from this realm's own address,
// inside the world's call to the handler: the handler runs as this realm,
// so its cur may spend this realm's coins and nothing else. It pays until
// block Closes() (Term blocks after it was deployed, about a week); after
// that it pays nobody, and its owner may Withdraw what is left. Not before:
// even if the stewards unlist the room, what is in the purse stays there
// until Closes(). Fund and Withdraw take the owner's main key, never a
// session key.
//
// Who has been paid is kept here, in Winners slots made at full length
// when the room is deployed: a payout overwrites one at the same length,
// so the realm stores no more bytes and the winner pays it no storage
// deposit. That meets the purpose of the stewards' rule 2 (visitors pay
// for nothing), not its letter (it writes its own realm on a visitor's
// command). A flag in the world would be simpler, but a player's flags go
// when they Leave, and the same account could then join again and be paid
// again. The room lint (the Workshop's, which the web client also runs on
// every deployed room's panel) reports this write as a visitor-pays error:
// it cannot tell that each string written to paid keeps its length, so the
// client shows this room with "Code check: 1 error".
//
// A session key may open it. The prize goes to the player's own main
// address (ctx.Actor) whatever key signed, so a session key, even a stolen
// one, cannot send it anywhere else; refusing it would only add a wallet
// approval. Declared AI residents (ctx.Agent) are not paid.
//
// It imports chain/banker. Whether mainnet's review would accept it was not
// tried; this room is meant for Onyx.

import (
	"chain"
	"chain/banker"
	"chain/runtime"
	"chain/runtime/unsafe"
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	"gno.land/p/nym-warren001/templates/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	Winners = 5
	Prize   = 100000 // ugnot to each winner: 0.1 GNOT
	Term    = 172800 // blocks it pays for after deployment: about a week at 3.5 s a block

	// observatory makes the star charts the strongbox wants; the world
	// stamps every item with the realm that minted it.
	observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

	// smallPrint is what the plate, and a payout, say the prize costs: the
	// opening command's fee and deposit, measured on a local chain (the
	// fee at the web client's gas, 1.2 x used + 500k, at 1 ugnot per 1,000
	// gas; docs/annex.md).
	smallPrint = "Small print: the command that opens the box pays its own fee and storage deposit, about 0.03 GNOT, so a winner clears about 0.07 GNOT."

	// free is an empty slot: as long as a paid one, an address (40 bytes),
	// "|" and the serial of the chart that opened the box (20 digits).
	free = "........................................|00000000000000000000"
)

var (
	paid   [Winners]string // who was paid, with which chart; free slots last
	closes int64           // the last block it pays in
	purse  address         // this realm's address, where its coins are
)

// testOwner owns the room under gno test only (see owner). If you copy this
// room, put your own address here.
const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	for i := range paid {
		paid[i] = free
	}
	closes = runtime.ChainHeight() + Term
	purse = cur.Address()
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: "The Strongbox",
		Blurb: "A bare stone vault with an iron strongbox bolted to the floor and a four-digit dial in its lid. " +
			"A brass plate on the wall promises a small prize to the first five who open it, paid by this room itself. " +
			"Read the plate.",
		Scene: "bg=stone;floor=stone;light=torch@2,0;light=t2:torch@9,0;prop=chest@5,4;prop=plate:noticeboard@7,2",
		Verbs: "dial,read",
	}, nil, handle)
}

// owner is the account that deploys this realm (in init, the realm before
// ours is the signer of the addpkg). gno test has no signer, so tests get
// testOwner.
func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return testOwner
}

// handle answers the room's verbs. It runs in the visitor's transaction,
// under this realm's authority.
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	switch {
	case ctx.Verb == "read" || ctx.Verb == "examine" && ctx.Mentions("plate", "sign"):
		r := kit.Say("The plate reads: THE FIRST " + strconv.Itoa(Winners) + " TO OPEN ME ARE PAID " + gnot(Prize) +
			" EACH, BY THIS ROOM. " + strconv.Itoa(left()) + " left; it pays until block " + strconv.FormatInt(closes, 10) + ".")
		r = r.Then(smallPrint)
		if _, ok := chart(ctx); !ok {
			return r.Then("Below it a row of four dark digits waits for someone who carries a star chart from the Observatory.")
		}
		// The player's combination, digit by digit, plus their own star's
		// bearing (the one on their chart), mod 10.
		code, star, row := templates.Code(ctx.Room, ctx.Actor, 4), templates.Code(observatory, ctx.Actor, 4), ""
		for i := 0; i < 4; i++ {
			row += " " + string(rune('0'+(code[i]-'0'+star[i]-'0')%10))
		}
		return r.Then("Below it four digits glow for you alone:"+row+". Scratched beside them: your star, taken away, digit by digit, never borrowing.",
			"(dial <code> on strongbox)")
	case ctx.Verb == "examine" && ctx.Mentions("strongbox", "box", "chest", "dial"):
		return kit.Say("An iron strongbox with a four-digit dial in its lid: dial <code> on strongbox. The plate on the wall says who it pays.")
	case ctx.Verb == "dial":
		code := ""
		for _, a := range ctx.Args {
			if _, err := strconv.Atoi(a); err == nil {
				code += a
			}
		}
		if code == "" {
			return kit.Say("Dial what? dial <code> on strongbox. The plate tells you how to find yours.")
		}
		return open(cur, ctx, code)
	}
	return kit.Unknown(ctx)
}

// open tries code on the strongbox for the player in ctx, and pays them
// if it is theirs and a prize is left. cur is the handler's own: only it
// may spend this realm's coins.
func open(cur realm, ctx kit.Ctx, code string) kit.Reply {
	switch {
	case ctx.Height > closes:
		return kit.Say("The dial is rusted fast: the strongbox paid until block " + strconv.FormatInt(closes, 10) + ".")
	case ctx.Agent:
		return kit.Say("The strongbox pays players, and you are a declared AI resident: the dial will not turn for you.")
	case slotOf(ctx.Actor.String(), 0, 40) >= 0:
		return kit.Say("The strongbox knows you: it has paid you already.")
	}
	c, ok := chart(ctx)
	if !ok {
		return kit.Say("The dial will not turn: the strongbox wants a star chart from the Observatory, one that has not opened it before.")
	}
	if code != templates.Code(ctx.Room, ctx.Actor, 4) {
		return kit.Say("The dial turns, and nothing gives. That is not your combination: the plate shows you yours.")
	}
	slot := slotOf(free[:40], 0, 40)
	if slot < 0 {
		return kit.Say("The strongbox swings open, empty: all " + strconv.Itoa(Winners) + " prizes are gone.")
	}
	b := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	if b.GetCoin(cur.Address(), "ugnot") < Prize {
		return kit.Say("The strongbox swings open, but its purse is short, so nothing is paid. Your prize waits: dial again once its owner has funded it.")
	}
	paid[slot] = ctx.Actor.String() + "|" + serial(c.Serial)
	b.SendCoins(cur.Address(), ctx.Actor, chain.Coins{{Denom: "ugnot", Amount: Prize}})
	// Only an echo: a Solve or a Show would store hundreds of bytes in the
	// world at the winner's deposit (see the package doc).
	return kit.Say("The strongbox swings open. This room has just paid "+gnot(Prize)+" to "+ctx.Actor.String()+".", smallPrint).
		Echo(ctx.Name + " opens the strongbox, and the room pays them " + gnot(Prize) + ".")
}

// chart returns the player's first star chart from the Observatory that
// has not opened the strongbox before.
func chart(ctx kit.Ctx) (kit.ItemRef, bool) {
	for _, it := range ctx.Held {
		if it.Issuer == observatory && it.Kind == "chart" && slotOf(serial(it.Serial), 41, 61) < 0 {
			return it, true
		}
	}
	return kit.ItemRef{}, false
}

// slotOf is the first slot whose bytes [from:to] are s, or -1.
func slotOf(s string, from, to int) int {
	for i, p := range paid {
		if p[from:to] == s {
			return i
		}
	}
	return -1
}

func left() int {
	n := 0
	for _, p := range paid {
		if p == free {
			n++
		}
	}
	return n
}

// serial is a chart's serial in 20 digits, so that every slot is as long.
func serial(n uint64) string {
	s := strconv.FormatUint(n, 10)
	for len(s) < 20 {
		s = "0" + s
	}
	return s
}

// gnot shows an amount of ugnot as GNOT: 100000 is "0.1 GNOT".
func gnot(u int64) string {
	s := strconv.FormatInt(u/1000000, 10)
	if f := u % 1000000; f != 0 {
		d := strconv.FormatInt(1000000+f, 10)[1:]
		for d[len(d)-1] == '0' {
			d = d[:len(d)-1]
		}
		s += "." + d
	}
	return s + " GNOT"
}

// Fund adds the ugnot attached to the call (-send) to the strongbox's
// purse, as the world's Tip does for a tip jar. Only the room's owner may,
// from a wallet with the main key, and only while it pays. (Coins sent to this realm's
// address any other way cannot be refused; they join the purse too.)
func Fund(cur realm) {
	prev := cur.Previous()
	if !prev.IsUserCall() {
		panic("bounty: call Fund directly from a wallet")
	}
	if _, _, _, isSession := runtime.GetSessionInfo(); isSession {
		panic("bounty: a session key cannot fund the strongbox; sign with your main key")
	}
	if prev.Address() != world.RoomOwner(cur.PkgPath()) {
		panic("bounty: only the room's owner funds the strongbox")
	}
	if runtime.ChainHeight() > closes {
		panic("bounty: the strongbox paid until block " + strconv.FormatInt(closes, 10) + "; it takes no more")
	}
	sent := unsafe.OriginSend()
	if len(sent) != 1 || sent[0].Denom != "ugnot" || sent[0].Amount <= 0 {
		panic("bounty: fund it with ugnot attached to the call, e.g. -send 500000ugnot")
	}
	chain.Emit("Fund", "amount", strconv.FormatInt(sent[0].Amount, 10)+"ugnot")
}

// Withdraw pays every ugnot left in the purse to the room's owner, once
// the strongbox has stopped paying (after block Closes()), and not before,
// listed or not. Owner only, from a wallet with the main key.
func Withdraw(cur realm) {
	prev := cur.Previous()
	if !prev.IsUserCall() {
		panic("bounty: call Withdraw directly from a wallet")
	}
	if len(unsafe.OriginSend()) > 0 {
		panic("bounty: Withdraw takes no coins")
	}
	if _, _, _, isSession := runtime.GetSessionInfo(); isSession {
		panic("bounty: a session key cannot withdraw; sign with your main key")
	}
	to := world.RoomOwner(cur.PkgPath())
	if prev.Address() != to {
		panic("bounty: only the room's owner may withdraw")
	}
	if runtime.ChainHeight() <= closes {
		panic("bounty: the strongbox pays until block " + strconv.FormatInt(closes, 10) + "; withdraw after it")
	}
	b := banker.NewBanker(banker.BankerTypeRealmSend, cur)
	amount := b.GetCoin(cur.Address(), "ugnot")
	if amount <= 0 {
		panic("bounty: the purse is empty")
	}
	b.SendCoins(cur.Address(), to, chain.Coins{{Denom: "ugnot", Amount: amount}})
	chain.Emit("Withdraw", "to", to.String(), "amount", strconv.FormatInt(amount, 10)+"ugnot")
}

// Purse is the ugnot the strongbox holds, Left the prizes not yet paid,
// Closes the last block it pays in, and Paid the addresses paid, one a
// line. Reads: they change nothing.
func Purse() int64 { return banker.NewReadonlyBanker().GetCoin(purse, "ugnot") }

func Left() int { return left() }

func Closes() int64 { return closes }

func Paid() string {
	out := ""
	for _, p := range paid {
		if p != free {
			out += p[:40] + "\n"
		}
	}
	return out
}

// Render shows the purse and who has been paid on this realm's gnoweb page.
func Render(_ string) string {
	s := "# The Strongbox\n\n" +
		"A room of the Warren that pays a small prize from this realm's own address: " + gnot(Prize) + " to each of the first " +
		strconv.Itoa(Winners) + " players who open it with a star chart from the Observatory and their own combination. " +
		smallPrint + "\n\n" +
		"- Purse: " + strconv.FormatInt(Purse(), 10) + " ugnot at `" + purse.String() + "`\n" +
		"- Prizes left: " + strconv.Itoa(left()) + " of " + strconv.Itoa(Winners) + "\n" +
		"- Pays until block " + strconv.FormatInt(closes, 10) + " (now " + strconv.FormatInt(runtime.ChainHeight(), 10) +
		"); after that its owner may withdraw what is left.\n\n" +
		"Paid so far (addresses, not people: one person can hold many):\n\n"
	if Paid() == "" {
		return s + "nobody yet.\n"
	}
	for _, p := range paid {
		if p != free {
			s += "- `" + p[:40] + "`\n"
		}
	}
	return s
}
