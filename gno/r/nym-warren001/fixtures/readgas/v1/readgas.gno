// Package readgas is a test fixture, never deployed to a public network: a measuring rig that asks one typed question about a Warren player in a transaction, through the world's typed reads, the passport or the Registry, so that the receipt shows what the question costs.
package readgas

import (
	"strconv"
	"strings"

	"gno.land/r/nym-warren001/passport/v1"
	"gno.land/r/nym-warren001/rooms/registry/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

const (
	observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"
	nowhere     = "gno.land/r/nym-warren001/nowhere/v1" // a room nobody has been in
)

// Ask asks addr question q and returns the answer. "none" asks nothing,
// so that the cost of the call itself can be taken away from the others.
func Ask(cur realm, q string, addr address) string {
	switch q {
	case "none":
		return "none"
	case "owner": // a typed read the world had before its four typed reads
		return string(world.RoomOwner("library"))
	case "w-name": // the world's typed reads
		return world.NameOf(addr)
	case "w-solves":
		return strconv.Itoa(world.SolvesOf(addr))
	case "w-solved":
		return yes(world.Solved(addr, observatory))
	case "w-solved-slug":
		return yes(world.Solved(addr, "observatory"))
	case "w-solved-no":
		return yes(world.Solved(addr, nowhere))
	case "w-holds":
		return yes(world.Holds(addr, observatory, "chart"))
	case "w-holds-no":
		return yes(world.Holds(addr, nowhere, ""))
	case "json": // the record the passport reads, built and not read
		return strconv.Itoa(len(world.PlayerJSON(string(addr))))
	case "joined":
		return yes(passport.Joined(addr))
	case "name":
		return passport.Read(addr).Name()
	case "solves":
		return strconv.Itoa(passport.Read(addr).Solves())
	case "solved":
		return yes(passport.Solved(addr, observatory))
	case "solved-no": // every room in the record looked at
		return yes(passport.Solved(addr, nowhere))
	case "holds":
		return yes(passport.Holds(addr, observatory, "chart"))
	case "holds-no": // every item looked at
		return yes(passport.Holds(addr, nowhere, ""))
	case "both": // one record, two questions
		r := passport.Read(addr)
		return yes(r.Solved(observatory) && r.Holds(observatory, "chart"))
	case "rooms":
		return strings.Join(passport.Read(addr).Rooms(), " ")
	case "registry":
		return yes(registry.Solved(addr, observatory))
	}
	panic("readgas: unknown question " + q)
}

func yes(b bool) string {
	if b {
		return "yes"
	}
	return "no"
}
