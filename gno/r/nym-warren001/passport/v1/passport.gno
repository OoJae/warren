// Package passport answers typed questions about a Warren player for other realms: has this address joined, which rooms has it solved, what does it carry.
package passport

import (
	"chain/markdown"
	"strconv"

	world "gno.land/r/nym-warren001/world/v1"
)

// How it works. The world has no typed reads for other realms, and its code
// is frozen, so this realm asks world.PlayerJSON and reads the JSON it gets
// back. That is sound because of how the world writes JSON (jstr in
// world/v1 reads.gno): inside a string every '"' becomes \". So a '"' that
// follows '{' or ',' is always one of the JSON's own quotes, never text a
// room or a player chose. Every pattern below holds such a quote followed
// by a key (`{"room":"`, `","issuer":"`, `],"solves":`), so it can only
// match the record's structure: an item named `","issuer":"x` is written
// `\",\"issuer\":\"x` and matches nothing. passport_test.gno plays hostile
// item names, notes, flags and resident fields against it.
//
// What it costs. Every question makes the world build the player's whole
// record (5.6M to 10.2M gas for records of 0.6 KB to 4 KB, measured by the
// C12 research on gnodev) and then reads it here. Read once and ask the
// Record several questions to pay for the record once. The README in this
// folder has the gas of each question, measured on a local chain.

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
	n := len(head)
	for n < len(head)+17 && n < len(js) && js[n] != '"' {
		n++
	}
	if !markdown.MatchCharsetN(js[len(head):n], 0, lowerHi, wordLo, wordHi, 3, 16) {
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
// such as "gno.land/r/nym-warren001/rooms/observatory/v1"; not a slug).
func Solved(addr address, path string) bool { return Read(addr).Solved(path) }

// Holds reports whether addr carries an item of kind minted by the realm at
// issuer. An empty issuer or kind matches any.
func Holds(addr address, issuer, kind string) bool { return Read(addr).Holds(issuer, kind) }

// Joined reports whether the record is a player's.
func (r Record) Joined() bool { return r.js != "" }

// Name is the player's name, or "".
func (r Record) Name() string {
	if r.js == "" {
		return ""
	}
	n := 9
	for r.js[n] != '"' {
		n++
	}
	return r.js[9:n]
}

// Solves is how many rooms the player has solved.
func (r Record) Solves() int {
	const key = `],"solves":`
	i := index(r.js, key, 0)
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
	r.progress()
	if !plain(path) {
		return false
	}
	// progress: [{"room":path,"visits":n,"solved":bool,"flags":[...]},...]
	key := `{"room":"` + path + `","visits":`
	i := index(r.js, key, 0)
	if i < 0 {
		return false
	}
	return at(r.js, digits(r.js, i+len(key)), `,"solved":true`)
}

// Rooms lists the paths of the rooms the player has solved, in the order
// they first came to them. It panics where Solved does.
func (r Record) Rooms() []string {
	r.progress()
	var out []string
	const key = `{"room":"`
	for i := index(r.js, key, 0); i >= 0; i = index(r.js, key, i) {
		i += len(key)
		j := index(r.js, `"`, i) // a path needs no escapes
		if j < 0 {
			break
		}
		path := r.js[i:j]
		const visits = `","visits":`
		if plain(path) && at(r.js, j, visits) && at(r.js, digits(r.js, j+len(visits)), `,"solved":true`) {
			out = append(out, path)
		}
		i = j
	}
	return out
}

// Holds reports whether the player carries an item of kind minted by the
// realm at issuer. An empty issuer or kind matches any. The issuer is the
// path the world stamped on the item when a realm made it, which no room
// can forge; a name or a kind proves nothing.
func (r Record) Holds(issuer, kind string) bool {
	if issuer != "" && !plain(issuer) || kind != "" && !plain(kind) {
		return false
	}
	// inventory: [{"serial":n,"kind":k,"name":s,"issuer":path,"note":s},...]
	const item, kindKey, issuerKey = `{"serial":`, `,"kind":"`, `","issuer":"`
	for i := index(r.js, item, 0); i >= 0; i = index(r.js, item, i) {
		i = digits(r.js, i+len(item))
		if !at(r.js, i, kindKey) {
			return false
		}
		i += len(kindKey)
		if kind != "" && !at(r.js, i, kind+`","name":"`) {
			continue
		}
		j := index(r.js, issuerKey, i)
		if j < 0 {
			return false
		}
		if issuer == "" || at(r.js, j+len(issuerKey), issuer+`","note":"`) {
			return true
		}
		i = j
	}
	return false
}

// progress panics unless the record lists the player's progress, its last
// key: a record from the world on Onyx (3b45dfc) ends with "commands":n}.
func (r Record) progress() {
	if n := len(r.js); n > 0 && r.js[n-2:] != "]}" {
		panic("passport: this world does not publish its players' progress, so it cannot tell which rooms they solved")
	}
}

// index returns the index of the first p in s at or after i, or -1.
//
// A loop over the bytes of a string costs a few thousand gas a byte on
// gno.land, and strings.Index is such a loop. markdown.MatchCharsetN runs
// natively for almost nothing a byte; asked whether every byte of s[i:j] is
// an ASCII byte other than p[0], it answers "no p[0] here" for a whole
// window in one call (kit.IsWord uses it the same way). The window doubles
// while it finds nothing and halves when it might have found something,
// down to 8 bytes, which are looked at one by one. A byte above 127 also
// stops it, so text in other scripts is read at the slow speed.
func index(s, p string, i int) int {
	lo, hi := ^uint64(0), ^uint64(0)
	if c := p[0]; c < 64 {
		lo &^= uint64(1) << c
	} else {
		hi &^= uint64(1) << (c - 64)
	}
	w := 64
	for i+len(p) <= len(s) {
		j := i + w
		if j > len(s) {
			j = len(s)
		}
		if markdown.MatchCharsetN(s[i:j], lo, hi, lo, hi, 0, w) {
			i, w = j, w*2
			continue
		}
		if w > 8 {
			w /= 2
			continue
		}
		for ; i < j; i++ {
			if s[i] == p[0] && at(s, i, p) {
				return i
			}
		}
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
