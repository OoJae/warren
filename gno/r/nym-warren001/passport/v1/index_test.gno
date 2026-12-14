package passport

import (
	"strings"
	"testing"
)

// index must find exactly what strings.Index finds, whatever the text and
// whichever byte of the pattern it looks for first: quotes, backslashes,
// braces and bytes above 127, in every window size it steps through and at
// the end of the string.
func TestIndex(t *testing.T) {
	alpha := []string{`"`, `\`, `{`, `,`, `:`, `]`, "a", "z", "0", " ", "é", "星", " ", `","issuer":"`, `{"room":"`}
	pats := []string{`"`, `{"room":"`, `","issuer":"`, `],"solves":`, `{"serial":`, "é", "a"}
	seed := uint32(7)
	next := func(n int) int {
		seed = seed*1664525 + 1013904223
		return int(seed>>8) % n
	}
	found := 0
	for round := 0; round < 300; round++ {
		s := ""
		for n := next(700); len(s) < n; {
			if next(4) == 0 {
				s += alpha[next(len(alpha))]
			} else {
				s += "plain-text/"
			}
		}
		p := pats[next(len(pats))]
		from := 0
		if len(s) > 0 {
			from = next(len(s) + 1)
		}
		want := strings.Index(s[from:], p)
		if want >= 0 {
			want += from
		}
		k := next(len(p)) // any byte of p may be the one looked for first
		if got := index(s, p, k, from); got != want {
			t.Fatalf("index(%q, %q, %d, %d) = %d, want %d", s, p, k, from, got, want)
		}
		if want >= 0 {
			found++
		}
	}
	if found < 50 || found > 250 {
		t.Errorf("%d of 300 rounds found their pattern: the test checks too little of one side", found)
	}
	if index("", `"`, 0, 0) != -1 || index(`"`, `"`, 0, 1) != -1 || index(`ab"`, `"`, 0, 0) != 2 {
		t.Errorf("index at the edges")
	}
}

// onyx is a record as the world on Onyx (commit 3b45dfc) writes it, read
// from rpc.onyx.testnets.gno.land on 14 December 2026: the README's tour
// player after the Star Chart. That world writes no progress.
const onyx = `{"name":"tourguide","address":"g14z37mthecrtj4ww63sjk6gdcddwls7gktaw5zp","room":"gno.land/r/nym-warren001/rooms/observatory/v1","slug":"observatory","inventory":[{"serial":1,"kind":"feather","name":"silver feather","issuer":"gno.land/r/nym-warren001/rooms/library/v1","note":"From the lectern's riddle book, light as breath."},{"serial":2,"kind":"lens","name":"brass lens","issuer":"gno.land/r/nym-warren001/rooms/tinker/v1","note":"Ground at the tinker's, ringed in brass."},{"serial":3,"kind":"chart","name":"star chart","issuer":"gno.land/r/nym-warren001/rooms/observatory/v1","note":"Bearing 4066, charted by tourguide at block 1842407."}],"solves":3,"trail":["commons","threshold","library","threshold","tinker","threshold","library","observatory"],"lifts":[],"resident":null,"joined":1842391,"last":1842408,"commands":17}`

// On the world Onyx runs, Name, Solves and Holds work, and Solved and Rooms
// refuse rather than answer false for a player who did solve.
func TestOnyxRecord(t *testing.T) {
	r := Record{js: onyx}
	const library, observatory = "gno.land/r/nym-warren001/rooms/library/v1", "gno.land/r/nym-warren001/rooms/observatory/v1"
	if r.Name() != "tourguide" || r.Solves() != 3 || !r.Holds(observatory, "chart") || !r.Holds(library, "feather") || r.Holds(library, "chart") {
		t.Errorf("the Onyx record reads wrong: %q, %d", r.Name(), r.Solves())
	}
	for _, f := range []func(){func() { r.Solved(observatory) }, func() { r.Rooms() }} {
		msg := ""
		func() {
			defer func() {
				if e := recover(); e != nil {
					msg = e.(string)
				}
			}()
			f()
		}()
		if !strings.Contains(msg, "does not publish its players' progress") {
			t.Errorf("Solved or Rooms on the Onyx record: %q", msg)
		}
	}
}
