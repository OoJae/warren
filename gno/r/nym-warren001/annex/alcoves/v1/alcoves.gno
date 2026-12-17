// Package alcoves is a hall of short rooms that players carve with one command, always shown as player-written and unreviewed.
package alcoves

// This realm is not a reviewed room. A steward who reads its code reviews
// the hall, not what players write in it: once it is listed, any player
// can put up to MaxText bytes of their own words under this room's name,
// at any time after the review, and nobody reads them first. That departs
// from the stewards' rules. Rule 4 says nothing in a listed room changes
// after review; here the alcoves change whenever a player carves or erases
// one, and the room's owner can erase any of them. Rule 3 (nothing
// hostile) is left to the players and to the owner's Erase. So whether to
// list it is not a question about this code, which the review answers, but
// about letting unreviewed player text stand under the world's name, and
// it needs a listing decision of its own: the listing reason should say
// so. It is meant for Onyx first.
//
// How it answers for that. Every alcove's text is marked as player-written
// and unreviewed wherever it appears (visit, the index, this realm's
// gnoweb page), with its writer's address. Each alcove belongs to the
// account that carved it; only that account or the room's owner, as the
// world records it, can erase it: "erase <name>" in the room, or Erase
// from a wallet, which works even when the room is unlisted. Erasing
// someone else's alcove needs the owner's main key, never a session key.
// The world's text cleaning (kit.Clean) applies to every alcove as to every
// reply, characters that show as nothing (zero-width, bidi, soft hyphen)
// are dropped, and the gnoweb page escapes the text, so that it shows as
// words and never as links, pictures or markup. An alcove is at most
// MaxText bytes under a name of at most MaxName, and one account may hold
// MaxEach.
//
// Storage. The hall has Slots alcoves, made at full length when the room
// is deployed, at the deployer's deposit. Carving or erasing one rewrites
// a slot at the same length, so the realm stores no more bytes and the
// carver pays it no deposit: rule 2's purpose (visitors pay for nothing),
// not its letter (nothing stored in the room's own realm on a visitor's
// command). When every slot is taken, the hall is full until an alcove is
// erased.
//
// The room lint (the Workshop's, which the web client also runs on every
// deployed room's panel) reports two errors here: visitor-pays, because
// carve and erase write hall, an array of strings, and the lint cannot tell
// that each keeps its length; and owner-can-change, because Erase does, as
// the hall's moderation. So the client shows this room with
// "Code check: 2 errors".

import (
	"chain"
	"chain/markdown"
	"chain/runtime"
	"chain/runtime/unsafe"
	"strconv"
	"strings"

	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	Slots   = 24  // alcoves in the hall
	MaxName = 12  // an alcove's name: one word of a-z, 0-9, - and _
	MaxText = 160 // bytes of an alcove's words
	MaxEach = 2   // alcoves one account may hold

	// A slot is its writer's address (40 bytes), its name and its words,
	// each padded with spaces to full length; an empty slot is all spaces.
	size = 40 + MaxName + MaxText
)

// hall holds every slot, each exactly size bytes. An array of fixed-length
// strings: rewriting one never changes how many bytes the realm stores.
var hall [Slots]string

// testOwner owns the room under gno test only (see owner). If you copy this
// room, put your own address here.
const testOwner = address("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s")

func init(cur realm) {
	for i := range hall {
		hall[i] = pad("", size)
	}
	if world.RoomOwner(cur.PkgPath()) != "" {
		return // a second init, under gno test only
	}
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur),
		Title: "The Alcoves",
		Blurb: "A long hall of small alcoves cut into the rock, each carved and furnished by a different player, in their own words. " +
			"Nobody reviews what they write. Read the index to see them, visit <name> to step into one, and carve <name> <words> to make your own.",
		Scene: "bg=cave;floor=moss;light=candle@2,2;light=c2:candle@9,2;prop=index:book.open@5,3;prop=table@6,3;prop=mushroom@1,5;prop=crystal@10,3",
		Verbs: "carve,visit,erase,read",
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
	case ctx.Verb == "read" || ctx.Verb == "examine" && ctx.Mentions("index", "book", "alcoves", "hall"):
		return index()
	case ctx.Verb == "visit":
		i := find(ctx.Arg(0))
		if i < 0 {
			return kit.Say("There is no alcove called that. Read the index.")
		}
		return kit.Say("Alcove "+ctx.Arg(0)+", carved by "+short(hall[i][:40])+". Player-written; no steward has read it:",
			"\""+trim(hall[i][40+MaxName:])+"\"")
	case ctx.Verb == "carve":
		return carve(ctx)
	case ctx.Verb == "erase":
		i := find(ctx.Arg(0))
		if i < 0 {
			return kit.Say("There is no alcove called that to erase.")
		}
		mine := hall[i][:40] == ctx.Actor.String()
		if !mine && ctx.Actor != world.RoomOwner(ctx.Room) {
			return kit.Say("Only its writer, or this hall's owner, can erase the alcove " + ctx.Arg(0) + ".")
		}
		if !mine && ctx.Session {
			// The owner's moderation needs the owner's main key, as the
			// world's own owner actions do: a session key, which may
			// play, may not erase other players' words.
			return kit.Say("A session key cannot erase someone else's alcove: sign with your main key.")
		}
		hall[i] = pad("", size)
		return kit.Say("You erase the alcove " + ctx.Arg(0) + ". Its niche stands bare for someone else.").
			Echo(ctx.Name + " erases the alcove " + ctx.Arg(0) + ".")
	}
	return kit.Unknown(ctx)
}

// index lists every alcove's name, perLine names to a line. The world cuts
// a reply line at kit.MaxLineLen (280 bytes), and a full hall's names come
// to 334 bytes, so they cannot share one line: at most 8 names of MaxName
// bytes and their commas make 110 bytes, and the reply is at most 5 lines
// (kit.MaxLines is 8).
func index() kit.Reply {
	const perLine = 8
	lines := []string{"The index lists " + strconv.Itoa(carved()) + " of " + strconv.Itoa(Slots) +
		" alcoves, every one written by a player and read by no steward:"}
	line, n := "", 0
	for _, s := range hall {
		name := trim(s[40 : 40+MaxName])
		if name == "" {
			continue
		}
		if n%perLine == 0 {
			if line != "" {
				lines = append(lines, line+",")
			}
			line = name
		} else {
			line += ", " + name
		}
		n++
	}
	if n == 0 {
		return kit.Say("The index is empty: nobody has carved an alcove yet. carve <name> <words> makes the first.")
	}
	return kit.Say(append(lines, line+".", "visit <name> to step into one.")...)
}

// carve makes the player an alcove: "carve <name> <words>". The words are
// taken from the command as typed, in their own case (the parser's
// arguments are lowercase and have lost their articles).
func carve(ctx kit.Ctx) kit.Reply {
	name := ctx.Arg(0)
	rest := strings.TrimSpace(ctx.Raw)
	word := ""
	for n := 0; n < 2; n++ { // past the verb, then the name
		rest = strings.TrimSpace(rest)
		i := strings.IndexByte(rest, ' ')
		if i < 0 {
			i = len(rest)
		}
		word, rest = rest[:i], rest[i:]
	}
	// The world has cleaned Raw already; kit.Clean is kept as a guard. It
	// leaves zero-width and other invisible characters, which visible
	// drops. Cut to MaxText on a rune boundary and trim first, so that Clean
	// finds clean text and returns it without its byte-by-byte loop (some
	// 27k gas a byte on chain: 4M for a full alcove).
	rest = strings.TrimSpace(visible(rest))
	if len(rest) > MaxText {
		n := MaxText
		for n > 0 && rest[n]&0xc0 == 0x80 { // rest[n] is a rune's continuation byte
			n--
		}
		rest = strings.TrimSpace(rest[:n])
	}
	text := kit.Clean(rest, MaxText)
	why := ""
	switch {
	case !kit.IsWord(name, MaxName) || !strings.EqualFold(strings.TrimRight(word, ".,!?;:"), name):
		why = "carve <name> <words>, where the name is one word of at most " + strconv.Itoa(MaxName) + " letters, digits, - or _"
	case text == "":
		why = "an alcove needs some words: carve <name> <words>"
	case find(name) >= 0:
		why = "there is an alcove called " + name + " already"
	case count(ctx.Actor.String()) >= MaxEach:
		why = "you have " + strconv.Itoa(MaxEach) + " alcoves already; erase one of yours first"
	case carved() == Slots:
		why = "every one of the " + strconv.Itoa(Slots) + " alcoves is taken until someone erases theirs"
	}
	if why != "" {
		return kit.Say("You cannot carve that: " + why + ".")
	}
	for i, s := range hall {
		if s[:40] == pad("", 40) {
			hall[i] = ctx.Actor.String() + pad(name, MaxName) + pad(text, MaxText)
			break
		}
	}
	return kit.Say("You carve the alcove "+name+" into the rock and furnish it with your words. It is yours: "+
		"only you, or this hall's owner, can erase it.", "Others will read it as player-written and unreviewed: visit "+name+".").
		Echo(ctx.Name + " carves a new alcove into the rock: " + name + ".")
}

// Erase empties the alcove called name. Its writer may, and so may the
// room's owner as the world records it, from a wallet and signed with the
// main key (never a session key); it works whether or not the room is
// listed. It emits an Erase event.
func Erase(cur realm, name string) {
	prev := cur.Previous()
	if !prev.IsUserCall() {
		panic("alcoves: call Erase directly from a wallet")
	}
	if len(unsafe.OriginSend()) > 0 {
		panic("alcoves: Erase takes no coins")
	}
	if _, _, _, isSession := runtime.GetSessionInfo(); isSession {
		panic("alcoves: a session key cannot erase; sign with your main key")
	}
	i := find(name)
	if i < 0 {
		panic("alcoves: there is no alcove called " + strconv.Quote(name))
	}
	writer := hall[i][:40]
	if prev.Address().String() != writer && prev.Address() != world.RoomOwner(cur.PkgPath()) {
		panic("alcoves: only its writer or the room's owner can erase an alcove")
	}
	hall[i] = pad("", size)
	chain.Emit("Erase", "name", name, "writer", writer, "by", prev.Address().String())
}

// Render lists every alcove on this realm's gnoweb page, each marked as
// player-written and unreviewed, its words escaped. A query: free.
func Render(_ string) string {
	s := "# The Alcoves\n\n" +
		"Short rooms that players carve with one command in the Warren. **Everything below the line is player-written and unreviewed**: " +
		"no steward has read it, and it can change at any time. Each alcove belongs to its writer; only the writer or this hall's owner can erase it.\n\n" +
		strconv.Itoa(carved()) + " of " + strconv.Itoa(Slots) + " alcoves carved.\n\n---\n\n"
	for _, h := range hall {
		if n := trim(h[40 : 40+MaxName]); n != "" {
			s += "**" + n + "**, carved by `" + h[:40] + "` (player-written, unreviewed): " + esc(trim(h[40+MaxName:])) + "\n\n"
		}
	}
	return s
}

// find is the slot of the alcove called name, or -1.
func find(name string) int {
	if name == "" || len(name) > MaxName {
		return -1
	}
	key := pad(name, MaxName)
	for i, s := range hall {
		if s[40:40+MaxName] == key {
			return i
		}
	}
	return -1
}

// count is how many alcoves writer holds; carved how many there are.
func count(writer string) int {
	n := 0
	for _, s := range hall {
		if s[:40] == writer {
			n++
		}
	}
	return n
}

func carved() int { return Slots - count(pad("", 40)) }

// pad fills s with spaces to n bytes, a few at a time.
func pad(s string, n int) string {
	const spaces = "                                "
	for len(s) < n {
		k := n - len(s)
		if k > len(spaces) {
			k = len(spaces)
		}
		s += spaces[:k]
	}
	return s
}

// trim drops the spaces pad added.
func trim(s string) string {
	n := len(s)
	for n > 0 && s[n-1] == ' ' {
		n--
	}
	return s[:n]
}

// visible drops what shows as nothing yet can hide, join or reorder words:
// zero-width spaces and joiners, the soft hyphen, bidi marks, isolates and
// overrides, word joiners and invisible operators, and the byte order mark
// (the set the world drops on its own pages), and makes the line and
// paragraph separators spaces. Printable ASCII, nearly all text, skips the
// loop; other text costs a few comparisons a rune (about 0.3M gas for a
// full alcove of it, in gno test).
func visible(s string) string {
	if s == "" || markdown.MatchCharsetN(s, printLo, printHi, printLo, printHi, 1, len(s)) {
		return s
	}
	out, start := "", 0
	for i, r := range s {
		// Most runes are none of these: two comparisons rule them out.
		if r < 0x2000 {
			if r != 0xad && r != 0x061c && r != 0x180e {
				continue
			}
		} else if r > 0x2069 && r != 0xfeff {
			continue
		}
		rep := ""
		switch {
		case r == 0x2028 || r == 0x2029:
			rep = " "
		case r == 0xad || r == 0x061c || r == 0x180e || (r >= 0x200b && r <= 0x200f) ||
			(r >= 0x202a && r <= 0x202e) || (r >= 0x2060 && r <= 0x2069) || r == 0xfeff:
			// dropped
		default:
			continue
		}
		out += s[start:i] + rep
		start = i + len(string(r)) // r is valid UTF-8 here: none of these is U+FFFD
	}
	return out + s[start:]
}

// Byte classes for markdown.MatchCharsetN (bit i of lo is byte i, bit i of
// hi is byte 64+i): printable ASCII, space to tilde.
const (
	printLo uint64 = 0xffffffff00000000
	printHi uint64 = 0x7fffffffffffffff
)

// short shows an address as g1abcd...wxyz.
func short(a string) string { return a[:6] + "..." + a[len(a)-4:] }

// esc makes a player's words safe to show in markdown as one line of plain
// text: inline punctuation escaped (no links, images, emphasis, HTML,
// mentions or table cells), as the stewards' page does for its reasons.
// The words are clean already (kit.Clean): no control or bidi characters.
func esc(s string) string {
	// Letters, digits, space and , . ? ' - mean nothing to markdown.
	const plainLo uint64 = 0x03ff000000000000 | 1<<' ' | 1<<',' | 1<<'.' | 1<<'?' | 1<<'\'' | 1<<'-'
	const plainHi uint64 = 0x07fffffe07fffffe
	if markdown.MatchCharsetN(s, plainLo, plainHi, plainLo, plainHi, 1, len(s)) {
		return s
	}
	s = markdown.EscapeInline(s)
	out, start := "", 0
	for i := 0; i < len(s); i++ {
		if c := s[i]; c == '@' || c == '|' { // EscapeInline escapes '$' (gno v1.9.0)
			out += s[start:i] + "\\" + string(c)
			start = i + 1
		}
	}
	return out + s[start:]
}
