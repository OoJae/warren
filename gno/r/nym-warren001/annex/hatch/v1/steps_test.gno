package hatch

import "testing"

// TestSteps: the hatch reads the step count from the outside world's
// record by the first "steps": in it, which is the key, since every string
// before it (address, handle) is quoted with its quotes escaped.
func TestSteps(t *testing.T) {
	for _, c := range []struct{ rec, want string }{
		{`{"address":"g1v9kxjcm9ta047h6lta047h6lta047h6lzd40gh","handle":"Odo","at":3,"steps":12,"joined":5,"journal":["\"steps\":99"]}`, "12"},
		{`{"address":"g1x","handle":"say \"steps\":7","at":0,"steps":0,"joined":1}`, "0"},
		{`{"steps":1234567890123}`, "123456789"},
		{`{"steps":x}`, "some"},
		{`{"at":1}`, "some"},
	} {
		if got := steps(c.rec); got != c.want {
			t.Errorf("steps(%s) = %q, want %q", c.rec, got, c.want)
		}
	}
}
