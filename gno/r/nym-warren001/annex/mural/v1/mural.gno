// Package mural is a wall of 32 by 7 tiles that anyone in the room can paint, one tile a command.
package mural

// Before listing. The picture lives in this realm: one [224]byte array,
// filled when the room is deployed. A paint writes one byte of it in place,
// so the array is as long after as before and the realm stores no more
// bytes: the painter pays this realm no storage deposit. That meets the
// purpose of the stewards' rule 2 (visitors pay for nothing) but not its
// letter (the handler stores nothing in its own realm on a visitor's
// command), and a steward who lists the room should say so in the listing
// reason, e.g. (194 bytes, under the stewards' 200)
//
//	A paint rewrites 1 byte of a fixed [224]byte in its realm: 0 net bytes there; painters pay only the world's cooldown flag (937 B, then 44 B). Rule 2's purpose, not its letter. Owner may Repaint.
//
// What a painter does pay for is the world's flag "last" (the block of
// their last paint, for the cooldown), stored in the world like any room's
// flag: measured on a local chain, 937 bytes on a player's first paint
// (0.0937 GNOT of deposit), 44 on the second, none after.
//
// Two more things the listing should weigh. Rule 3: 32 by 7 tiles can
// spell a short word. The cooldown slows one account, not many, and not
// even one for long: the flag is the player's, and Leave deletes a
// player's flags, so an account that leaves and joins again (two
// transactions) can paint at once. Rule 4: the room's owner can repaint any
// tiles at any time (Repaint), from a wallet and with the main key, never a
// session key. That is the wall's only moderation, and every use of it is
// an event on chain.
//
// The room lint (the Workshop's, which the web client also runs on every
// deployed room's panel) reports one error here: owner-can-change, because
// Repaint writes canvas, and Repaint is the moderation. A paint writes
// canvas too, but one element of an array of bytes that init fills, which
// stores nothing, and the lint lets that pass. The client shows this room
// with "Code check: 1 error".

import (
	"chain"
	"chain/markdown"
	"chain/runtime"
	"chain/runtime/unsafe"
	"strconv"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	Wide     = 32
	High     = 7
	Cooldown = 16 // blocks a painter waits between paints: about a minute

	// palette is the colours a tile can take, by letter; x scrapes a tile
	// bare, which is stored as a dot.
	palette = "roygbpwkx"
)

// canvas is the mural, row by row. An array, not a slice or a string: its
// length is part of its type, so a paint changes one element in place and
// never the number of bytes the realm stores.
var canvas [Wide * High]byte

// testOwner owns the room under gno test only (see owner). If you copy this
// room, put your own address here.
const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	for i := range canvas {
		canvas[i] = '.'
	}
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: "The Mural",
		Blurb: "A long gallery with one bare plaster wall, 32 tiles wide and 7 high, and pots of paint along the floor. " +
			"Anyone may paint one tile at a time, and everyone sees it: paint <column> <row> <colour>. " +
			"Examine the mural to see it, and the pots for the colours.",
		Scene: "bg=brick;floor=tile;light=lantern@2,2;light=l2:lantern@9,2;prop=cauldron@3,5;prop=c2:cauldron@8,5;prop=barrel@0,6",
		Verbs: "paint",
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
	case ctx.Verb == "examine" && ctx.Mentions("mural", "wall", "picture", "painting"):
		lines := []string{"Columns 1 to 32 run left to right, rows 1 to 7 top to bottom; a dot is bare plaster."}
		for y := 0; y < High; y++ {
			lines = append(lines, string(canvas[y*Wide:(y+1)*Wide]))
		}
		return kit.Say(lines...)
	case ctx.Verb == "examine" && ctx.Mentions("pots", "pot", "paint", "paints", "colours", "colors"):
		return kit.Say("Pots of paint: r red, o orange, y yellow, g green, b blue, p purple, w white, k black; x scrapes a tile bare. " +
			"paint <column 1-32> <row 1-7> <colour>, then wait " + strconv.Itoa(Cooldown) + " blocks for your brush to dry.")
	case ctx.Verb == "paint":
		x, ex := strconv.Atoi(ctx.Arg(0))
		y, ey := strconv.Atoi(ctx.Arg(1))
		c := ctx.Arg(2)
		if ex != nil || ey != nil || x < 1 || x > Wide || y < 1 || y > High || len(c) != 1 || !has(palette, c[0]) {
			return kit.Say("Paint where, and what colour? paint <column 1-32> <row 1-7> <colour: r o y g b p w k, or x to scrape>.")
		}
		if last, err := strconv.ParseInt(ctx.Flag("last"), 10, 64); err == nil && ctx.Height-last < Cooldown {
			return kit.Say("Your brush is still wet. Wait " + strconv.FormatInt(Cooldown-(ctx.Height-last), 10) + " more blocks.")
		}
		b := c[0]
		if b == 'x' {
			b = '.'
		}
		i := (y-1)*Wide + x - 1
		if canvas[i] == b {
			return kit.Say("That tile is " + name(b) + " already.")
		}
		canvas[i] = b
		// The flag is twelve digits whatever the height, so that setting
		// it again stores no more bytes than it replaces.
		h := strconv.FormatInt(ctx.Height, 10)
		for len(h) < 12 {
			h = "0" + h
		}
		return kit.Say("You paint tile "+strconv.Itoa(x)+","+strconv.Itoa(y)+" "+name(b)+". Examine the mural to see it.").Set("last", h)
	}
	return kit.Unknown(ctx)
}

// Repaint paints colours (one palette letter a tile) into row y, from
// column x rightwards. Only the room's owner, as the world records it, may
// call it, from a wallet and with the main key (never a session key): it is
// how a word nobody should see comes off the wall. It writes in place,
// like a paint, and emits a Repaint event.
func Repaint(cur realm, x, y int, colours string) {
	prev := cur.Previous()
	if !prev.IsUserCall() {
		panic("mural: call Repaint directly from a wallet")
	}
	if len(unsafe.OriginSend()) > 0 {
		panic("mural: Repaint takes no coins")
	}
	if _, _, _, isSession := runtime.GetSessionInfo(); isSession {
		panic("mural: a session key cannot repaint; sign with your main key")
	}
	if prev.Address() != world.RoomOwner(cur.PkgPath()) {
		panic("mural: only the room's owner can repaint")
	}
	if x < 1 || y < 1 || y > High || colours == "" || x-1+len(colours) > Wide {
		panic("mural: the colours must fit in row y (1-7) from column x (1-32)")
	}
	for i := 0; i < len(colours); i++ {
		if !has(palette, colours[i]) {
			panic("mural: colours are letters of " + palette)
		}
	}
	for i := 0; i < len(colours); i++ {
		b := colours[i]
		if b == 'x' {
			b = '.'
		}
		canvas[(y-1)*Wide+x-1+i] = b
	}
	chain.Emit("Repaint", "by", prev.Address().String(), "x", strconv.Itoa(x), "y", strconv.Itoa(y), "colours", colours)
}

// Pixels is the mural as High rows of Wide letters (a dot for bare
// plaster) joined by newlines. A read: it changes nothing.
func Pixels() string {
	out := ""
	for y := 0; y < High; y++ {
		if y > 0 {
			out += "\n"
		}
		out += string(canvas[y*Wide : (y+1)*Wide])
	}
	return out
}

// Render draws the mural as an SVG image on this realm's gnoweb page. A
// query: it costs nobody anything.
func Render(_ string) string {
	const cell = 12
	svg := `<svg xmlns="http://www.w3.org/2000/svg" width="384" height="84" viewBox="0 0 384 84">` +
		`<rect width="384" height="84" fill="tan"/>`
	for i, b := range canvas {
		if b != '.' {
			svg += `<rect x="` + strconv.Itoa(i%Wide*cell) + `" y="` + strconv.Itoa(i/Wide*cell) +
				`" width="12" height="12" fill="` + fill(b) + `"/>`
		}
	}
	svg += `</svg>`
	// No '#' or '%' in the SVG, so PercentEncodeURL (native) is all the
	// data: URI needs.
	return "# The Mural\n\n" +
		"Painted one tile at a time by whoever stands in the room: `paint <column> <row> <colour>`, " +
		"one paint every " + strconv.Itoa(Cooldown) + " blocks. Its owner can paint over anything.\n\n" +
		"![The mural, 32 by 7 tiles](data:image/svg+xml;charset=utf-8," + markdown.PercentEncodeURL(svg) + ")\n\n" +
		"```\n" + Pixels() + "\n```\n"
}

func has(s string, b byte) bool {
	for i := 0; i < len(s); i++ {
		if s[i] == b {
			return true
		}
	}
	return false
}

// name is a tile's colour in words.
func name(b byte) string {
	switch b {
	case 'r':
		return "red"
	case 'o':
		return "orange"
	case 'y':
		return "yellow"
	case 'g':
		return "green"
	case 'b':
		return "blue"
	case 'p':
		return "purple"
	case 'w':
		return "white"
	case 'k':
		return "black"
	}
	return "bare"
}

// fill is a tile's colour in SVG, named so that no '#' needs escaping.
func fill(b byte) string {
	switch b {
	case 'r':
		return "crimson"
	case 'o':
		return "darkorange"
	case 'y':
		return "gold"
	case 'g':
		return "seagreen"
	case 'b':
		return "royalblue"
	case 'p':
		return "purple"
	case 'w':
		return "white"
	}
	return "black"
}
