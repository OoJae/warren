// Package passport answers typed questions about a Warren player for other realms, on a world that publishes its players only as JSON: has this address joined, which rooms has it solved, what does it carry.
package passport

import (
	"chain/markdown"
	"strconv"

	world "gno.land/r/nym-warren001/world/v1"
)

// Which read to use. The world in this repository has four typed reads of
// its own (world.Solved, Holds, NameOf and SolvesOf; docs/world-reads.md),
// which cost a calling realm about the same whatever the player's record
// holds. A realm on that world should call them. This realm is for a world
// without them: the world on Onyx, from commit 3b45dfc, publishes a player
// only as JSON. On that world Joined, Name, Solves and Holds work, and
// Solved and Rooms panic, because its JSON has no progress. Rooms, the list
// of rooms a player solved, has no typed read in either world.
//
// How it works. It asks world.PlayerJSON and reads the JSON it gets back.
// That is sound because of how the world writes JSON (jstr in world/v1
// reads.gno): inside a string every '"' becomes \". So a '"' that follows
// '{' or ',' is always one of the JSON's own quotes, never text a room or a
// player chose. Every pattern below holds such a quote followed by a key
// (`{"room":"`, `","issuer":"`, `],"solves":`), so it can only match the
// record's structure: an item named `","issuer":"x` is written
// `\",\"issuer\":\"x` and matches nothing. passport_test.gno plays hostile
// item names, notes, flags and resident fields against it.
//
// What it costs. Every question makes the world build the player's whole
// record, and most of the gas is that. Measured on a local gnodev v1.8.1
// by tools/reads/measure.mts, one question asked by a realm in a
// transaction took, in gas, for 6 players with records of 340 to 1,303 B,
// and for one with 24 items (6,227 B):
//
//	world.PlayerJSON alone   6.17M to 7.74M     11.45M
//	Joined, Name             6.98M to 8.63M     12.27M to 12.34M
//	Solves                   7.12M to 8.72M     12.50M
//	Solved                   7.54M to 9.59M     13.19M
//	Holds                    7.33M to 9.75M     16.14M to 18.82M
//	Rooms                    7.66M to 10.23M    13.59M
//	world.Solved, by path    4.66M to 4.69M     4.69M
//
// A record of 22 items named to look like the world's JSON took 41.05M to
// 52.39M, of which PlayerJSON took 40.24M (world.Solved: 4.69M). Read once
// and ask the Record several questions to pay for the record once: Solved
// and Holds on one Read took 7.47M to 10.20M. README.md in this folder
// has the table.

// Record is a player's record as the world wrote it, read once. Only Read
// makes one, and only after checking that it is the record of the address
// it was asked for.
type Record struct {
	js string // world.PlayerJSON, or "" when the address has not joined
}

// Read reads addr's record. The world finds a player by name before
// address, so Read checks the address in the answer: address("alice") is
// not alice. A Record of an address that has not joined answers false, 0
// and "" to everything.
func Read(addr address) Record {
	js := world.PlayerJSON(string(addr))
	// {"name":"<name>","address":"<addr>","room":...; a name is 3 to 16
	// bytes of a-z, 0-9, _ and -, so the name ends at the first quote.
	const head = `{"name":"`
	if len(js) < len(head)+3 || js[:len(head)] != head {
		return Record{}
	}
	n := index(js, `"`, 0, len(head))
	if n < 0 || !markdown.MatchCharsetN(js[len(head):n], 0, lowerHi, wordLo, wordHi, 3, 16) {
		return Record{}
	}
	if !at(js, n, `","address":"`+string(addr)+`","room":"`) {
		return Record{}
	}
	return Record{js: js}
}

// Joined reports whether addr is a player of the Warren.
func Joined(addr address) bool { return Read(addr).Joined() }

// Solved reports whether addr has solved the room at path (a package path,
// such as "gno.land/r/nym-warren001/rooms/observatory/v1"). A slug answers
// false here, where world.Solved would look it up: pass the path to both.
func Solved(addr address, path string) bool { return Read(addr).Solved(path) }

// Holds reports whether addr carries an item of kind minted by the realm at
// issuer. An empty kind matches any kind; an empty issuer matches nothing,
// as in world.Holds.
func Holds(addr address, issuer, kind string) bool { return Read(addr).Holds(issuer, kind) }

// Joined reports whether the record is a player's.
func (r Record) Joined() bool { return r.js != "" }

// Name is the player's name, or "".
func (r Record) Name() string {
	if r.js == "" {
		return ""
	}
	return r.js[9:index(r.js, `"`, 0, 9)]
}

// Solves is how many rooms the player has solved.
func (r Record) Solves() int {
	const key = `],"solves":`
	i := index(r.js, key, 0, 0)
	if i < 0 {
		return 0
	}
	i += len(key)
	n, _ := strconv.Atoi(r.js[i:digits(r.js, i)])
	return n
}

// Solved reports whether the player has solved the room at path. It panics
// on a world that does not publish its players' progress: the world on
// Onyx, from commit 3b45dfc, does not (Joined, Name, Solves and Holds still
// work there).
func (r Record) Solved(path string) bool {
	prog := r.progress()
	if !plain(path) {
		return false
	}
	// [{"room":path,"visits":n,"solved":bool,"flags":[...]},...]
	key := `{"room":"` + path + `","visits":`
	i := index(prog, key, 0, 0)
	return i >= 0 && at(prog, digits(prog, i+len(key)), `,"solved":true`)
}

// Rooms lists the paths of the rooms the player has solved, in the order
// they first came to them. It panics where Solved does.
func (r Record) Rooms() []string {
	prog := r.progress()
	var out []string
	const key, visits = `{"room":"`, `","visits":`
	for i := index(prog, key, 0, 0); i >= 0; i = index(prog, key, 0, i) {
		i += len(key)
		j := index(prog, `"`, 0, i) // a path needs no escapes
		if j < 0 {
			break
		}
		if at(prog, j, visits) && at(prog, digits(prog, j+len(visits)), `,"solved":true`) && plain(prog[i:j]) {
			out = append(out, prog[i:j])
		}
		i = j
	}
	return out
}

// Holds reports whether the player carries an item of kind minted by the
// realm at issuer. An empty kind matches any kind from issuer. An empty
// issuer matches nothing, as in world.Holds: the issuer is the path the
// world stamped on the item when a realm made it, which no room can forge,
// and a name or a kind alone proves nothing.
func (r Record) Holds(issuer, kind string) bool {
	if !plain(issuer) || kind != "" && !plain(kind) {
		return false
	}
	// [{"serial":n,"kind":k,"name":s,"issuer":path,"note":s},...],"solves":
	end := index(r.js, `],"solves":`, 0, 0)
	if end < 0 {
		return false
	}
	inv := r.js[:end]
	const item, kindKey, issuerKey = `{"serial":`, `,"kind":"`, `","issuer":"`
	wantKind, wantIssuer := kind+`","name":"`, issuer+`","note":"`
	for i := index(inv, item, 0, 0); i >= 0; i = index(inv, item, 0, i) {
		i = digits(inv, i+len(item)) + len(kindKey)
		if kind != "" && (i+len(wantKind) > len(inv) || inv[i:i+len(wantKind)] != wantKind) {
			continue
		}
		j := index(inv, issuerKey, 10, i) // its colon
		if j < 0 {
			return false
		}
		j += len(issuerKey)
		if j+len(wantIssuer) <= len(inv) && inv[j:j+len(wantIssuer)] == wantIssuer {
			return true
		}
		i = j
	}
	return false
}

// progress returns the record's progress, its last key, and panics if it
// has none: a record from the world on Onyx (3b45dfc) ends "commands":n}.
func (r Record) progress() string {
	if r.js == "" {
		return ""
	}
	const key = `,"progress":[`
	i := index(r.js, key, len(key)-1, 0) // its bracket
	if i < 0 || r.js[len(r.js)-2:] != "]}" {
		panic("passport: this world does not publish its players' progress, so it cannot tell which rooms they solved")
	}
	return r.js[i+len(key)-1:]
}

// index returns the index of the first p in s at or after i, or -1. It
// looks for p[k] first: callers pick the byte of p that is rarest in a
// record, a brace or a bracket where p has one.
//
// A loop over the bytes of a string costs a few thousand gas a byte on
// gno.land, and strings.Index is such a loop. markdown.MatchCharsetN runs
// natively for almost nothing a byte; asked whether every byte of s[i:j] is
// an ASCII byte other than p[k], it answers "not here" for a whole window
// in one call (kit.IsWord uses it the same way). The window doubles while
// nothing is there; when something is, halving it finds the byte. A run of
// bytes above 127, which MatchCharsetN refuses too, is stepped over one by
// one, so text in other scripts is read at the slow speed.
func index(s, p string, k, i int) int {
	c := p[k]
	lo, hi := ^uint64(0), ^uint64(0)
	if c < 64 {
		lo &^= uint64(1) << c
	} else {
		hi &^= uint64(1) << (c - 64)
	}
	i += k
	w := 64
	for i-k+len(p) <= len(s) {
		j := i + w
		if j > len(s) {
			j = len(s)
		}
		if markdown.MatchCharsetN(s[i:j], lo, hi, lo, hi, 0, w) {
			i, w = j, w*2
			continue
		}
		for j-i > 1 {
			m := i + (j-i)/2
			if markdown.MatchCharsetN(s[i:m], lo, hi, lo, hi, 0, w) {
				i = m
			} else {
				j = m
			}
		}
		if s[i] == c && i-k+len(p) <= len(s) && s[i-k:i-k+len(p)] == p {
			return i - k
		}
		for i++; i < len(s) && s[i] >= 128 && s[i] != c; i++ {
		}
		w = 64
	}
	return -1
}

// at reports whether s holds p at i.
func at(s string, i int, p string) bool {
	return i >= 0 && i+len(p) <= len(s) && s[i:i+len(p)] == p
}

// digits returns the index of the first byte at or after i that is not a
// decimal digit.
func digits(s string, i int) int {
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	return i
}

// plain reports whether s could be a package path or an item kind: a-z,
// 0-9, '/', '.', '-' and '_', nothing the world would escape in JSON, so
// that it can be compared with the record as it is written.
func plain(s string) bool {
	return markdown.MatchCharsetN(s, pathLo, wordHi, pathLo, wordHi, 1, 256)
}

// Byte classes for markdown.MatchCharsetN: lo bit i stands for byte i
// (0-63), hi bit i for byte 64+i.
const (
	digitLo uint64 = 0x03ff000000000000 // '0' .. '9'
	wordLo  uint64 = digitLo | 1<<45    // and '-'
	pathLo  uint64 = wordLo | 1<<46 | 1<<47
	lowerHi uint64 = 0x07fffffe00000000 // 'a' .. 'z'
	wordHi  uint64 = lowerHi | 1<<31    // and '_'
)
