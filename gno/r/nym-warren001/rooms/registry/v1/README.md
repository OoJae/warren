# The Registry: a ledger of solves, read in one call

A room of the Warren with a ledger. A player signs it from their own wallet
for a room they have solved; the clerk checks with the world (through
`passport/v1`) and enters the room on the player's page. Any realm can then
check that page in one cheap call:

```go
import "gno.land/r/nym-warren001/rooms/registry/v1"

const observatory = "gno.land/r/nym-warren001/rooms/observatory/v1"

func Enter(cur realm) string {
	if !registry.Solved(cur.Previous().Address(), observatory) {
		panic("sign the Warren's Registry after charting your star")
	}
	// ... let them in ...
	return "Welcome."
}
```

A player signs with `gnokey maketx call -pkgpath
gno.land/r/nym-warren001/rooms/registry/v1 -func Sign -args
gno.land/r/nym-warren001/rooms/observatory/v1 ...`, from their main key.

| Call | What it does |
|---|---|
| `Sign(path)` | enters the room at `path` on the caller's page, if the world says they solved it; from a wallet only |
| `Erase()` | removes the caller's page; the chain refunds its deposit to the caller |
| `Solved(addr, path)` | whether addr's page lists the room at `path` |
| `Signed(addr)` | the block of addr's last signature, or 0 |
| `Rooms(addr)` | the rooms on addr's page (a copy) |

## Why it is built this way

The stewards' second rule says a room stores nothing in its own realm on a
visitor's command. A ledger that a room wrote when a visitor typed `sign`
would break it. So the Registry is scenery: it has no handler and no
describe func, none of its code runs when a player walks in or types, and
the world lists it as soon as it registers (`registry_test.gno` checks
`"listed":true`). A player who types `sign ledger` in the room is told
`"sign" is not a command here.`

The ledger is written only by `Sign`, called from the player's own wallet,
outside the world:

- `Sign` requires `IsUserCall`: a realm cannot sign, so no room can sign for
  a visitor in the middle of a command. A session key may only call the
  world (README, Session accounts), so it cannot sign either.
- A player signs only their own page and pays its deposit. Only `Erase`, by
  the same player, frees it, so the refund goes to them.
- The room's owner has no power over the ledger: no exported function
  changes what the room does (the stewards' fourth rule).
- It records solves, not items: an item can be passed to another account,
  and a solve cannot.

Registration by the room owner's key would also store nothing on a
visitor's command, but the owner would be the only writer, and every solve
would wait on them. Signing for yourself keeps the same property without
giving the owner a power.

A page says what the world said when it was signed. A player who leaves the
Warren keeps their page until they erase it; `passport/v1` asks the world
itself, at a higher price.

## What it costs

Measured on 14 Dec 2026 on a local gnodev v1.8.1, with the Warren launched
and seeded, by `tools/reads/measure.mts`. Storage costs 100 ugnot a byte.

| Call | Gas | Stored |
|---|---:|---:|
| `Sign`, a new page | 10.66M to 13.64M | 1,543 B (the ledger's first page) to 2,535 B |
| `Sign`, one more room on a page | 11.83M to 13.51M | 102 to 108 B |
| `Sign`, a room already on the page | 11.78M | 0 B |
| `Sign`, refused (not solved) | 7.41M to 13.05M | 0 B |
| `Erase`, a page of three rooms | 4.24M | -2,735 B, refunded |
| `Solved`, asked by another realm in a transaction | 2.80M to 3.17M | 0 B |
| Deploying the package, with its registration in the world | 45.43M | 18,823 B |
| A visitor walks in (`go ledger`), first visit | 10.79M | 310 B, in the world |
| A visitor types `look` or `sign ledger` in the room | 6.45M to 6.86M | 0 B |

- The visitor's rows were sent one by one with gnokey on the same chain.
  The Registry's own storage (`vm/qstorage`) stayed at 18,374 B through
  them: a visitor stores nothing in it.
- The most a signature stored is a new page, 2,535 B: 253,500 ugnot of
  deposit, about 0.25 GNOT.
- Deploying it took 1,882,300 ugnot of deposit, paid once by the deployer.
- `Sign` asks the world through the passport, so it costs what a passport
  question costs plus the write. For the hostile record of
  `fixtures/lookalike/v1` it took 46.83M gas, most of it the world's
  `PlayerJSON` (40.22M). `Sign` is a wallet call, not a command in the
  world, and the player pays for their own record.
- A page lists at most `MaxRooms` (32) rooms.

## Where it works

It compiles against the world Onyx runs (commit 3b45dfc), but `Sign` needs
`passport.Solved`, which panics there: Onyx's world does not publish its
players' progress. On Onyx no page could be signed.

## Deploying it

Deploy `passport/v1` first, then this package. The room registers itself
at deploy time, owned by the deployer, and as scenery it is listed at once.
Then a way in is dug with `world.Dig`: by the owner of the room it leaves
from, or by the Registry's owner from an open room (world/v1 build.gno,
`Dig`). `tools/reads/measure.mts` digs `ledger` from the Portal Hall with the
launch key: `Dig("portalhall", "ledger", "registry", "out")`.
