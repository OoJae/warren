# The Registry: a ledger of solves, read in one call

A room of the Warren with a ledger. A player signs it from their main key
for a room they have solved; the clerk checks with the world (its typed
reads, `world.NameOf` and `world.Solved`) and enters the room on the
player's page. Any realm can then check that page in one call:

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

A player signs with gnokey, from their main key:

```sh
gnokey maketx call -pkgpath gno.land/r/nym-warren001/rooms/registry/v1 -func Sign \
  -args gno.land/r/nym-warren001/rooms/observatory/v1 \
  -gas-wanted 20000000 -gas-fee 20000ugnot -max-deposit 300000ugnot \
  -broadcast -chainid <chain id> -remote <rpc> <your key>
```

The Registry's page on gnoweb shows the same command. On a local chain it
signed a new page for 9.83M gas and a 254,800 ugnot deposit, inside its
caps. The web client has no way to sign yet, so inside the world there is
nothing to do in the room, and its description says so.

| Call | What it does |
|---|---|
| `Sign(path)` | enters the room at `path` on the caller's page, if the world says they solved it; from a main key only |
| `Erase()` | removes the caller's page; the chain refunds the caller for the bytes it frees |
| `Solved(addr, path)` | whether addr's page lists the room at `path` |
| `Signed(addr)` | the block of addr's last signature, or 0 |
| `Rooms(addr)` | the rooms on addr's page (a copy) |

## When it pays off

On a world with typed reads, a gate can ask `world.Solved` directly for
4.7M gas. `registry.Solved` costs 2.7M to 3.2M, so a signed page saves an
importer about 1.5M to 2M gas a check (0.0015 to 0.002 GNOT). Signing costs
the player 7M to 11M gas, paid as the 0.02 GNOT fee of the command above,
and locks about 0.25 GNOT of deposit for the page until they erase it. In
gas alone a page pays for its signature after 10 to 15 checks; the deposit
comes back only on `Erase`. Where nobody checks a player many times, ask
the world.

## Why it is built this way

The stewards' second rule says a room stores nothing in its own realm on a
visitor's command. A ledger that a room wrote when a visitor typed `sign`
would break it. So the Registry is scenery: it has no handler and no
describe func, none of its code runs when a player walks in or types, and
the world lists it as soon as it registers (`registry_test.gno` checks
`"listed":true`). A player who types `sign ledger` in the room is told
`"sign" is not a command here.`

The ledger is written only by `Sign`, called from the player's main key,
outside the world:

- `Sign` requires `IsUserCall`: a realm cannot sign, so no room can sign for
  a visitor in the middle of a command.
- `Sign` refuses a session key (`runtime.GetSessionInfo`), as the world
  refuses its main-key actions, because a page locks a deposit from the
  main account. `gno test` cannot fake a session; `tools/reads/measure.mts`
  checks it on a local chain, where a session scoped to the Registry and
  the readgas rig made a readgas call and had its `Sign` refused.
- `Sign` takes a package path, not a slug: a slug names whichever room
  took it first.
- A player signs only their own page and pays its deposit. Only `Erase`, by
  the same player, frees it, and the refund goes to them.
- The room's owner has no power over the ledger: no exported function
  changes what the room does (the stewards' fourth rule).
- It records solves, not items: an item can be passed to another account,
  and a solve cannot.

Registration by the room owner's key would also store nothing on a
visitor's command, but the owner would be the only writer, and every solve
would wait on them. Signing for yourself keeps the same property without
giving the owner a power.

A page says what the world said when it was signed. A player who leaves the
Warren keeps their page until they erase it; `world.Solved` asks the world
itself, at a higher price.

**Listing does not govern the ledger.** As scenery the Registry is listed
without a steward reading `Sign` or `Erase` (rule 2 covers a room's handler
and describe func, and it has neither), and unlisting the room does not
stop the ledger: `Sign` and `Solved` keep working. A steward should read
both before a way into the room is dug.

## What it costs

Measured on 14 Dec 2026 by `tools/reads/measure.mts`, twice, each time on a
fresh local gnodev v1.8.1 with the Warren launched and seeded; the ranges
cover both runs. Storage costs 100 ugnot a byte.

| Call | Gas | Stored |
|---|---:|---:|
| `Sign`, a new page | 7.25M to 10.79M | 1,543 B (the ledger's first page); 2,525 to 2,573 B with 1 to 27 pages already on it |
| `Sign`, one more room on a page | 7.56M to 8.62M | 102 to 108 B |
| `Sign`, a room already on the page | 6.75M to 6.77M | 0 B |
| `Sign`, refused: not solved / a slug / a session key | 4.99M to 5.02M / 4.80M to 4.81M / 1.38M | 0 B |
| `Erase`, a page of one room / of three rooms | 5.57M / 4.24M | -2,531 B / -2,735 B, refunded |
| `Solved`, asked by another realm in a transaction | 2.66M to 3.17M | 0 B |
| Deploying the package without its tests, with its registration in the world | 37.85M to 37.91M (46.41M to 46.47M with tests, simulated) | 18,680 B |
| A visitor walks in (`go ledger`), first visit / again | 10.24M to 10.25M / 10.20M to 10.21M | 290 B / 181 B, in the world |
| A visitor types `look`, `examine ledger`, `sign ledger` or `read ledger` | 6.44M to 6.88M | 0 B |

- The one-room `Erase` was sent by hand with gnokey on the first chain,
  before the command at the top of this page signed a new page there.
- The visitor's rows are a fresh player's walk from the Portal Hall. The
  Registry's own storage (`vm/qstorage`) was read before the walk and after
  each command, and stayed at 18,344 B: a visitor stores nothing in it.
- A new page stored 2,525 to 2,573 B (at most 257,300 ugnot, about 0.26
  GNOT) with up to 27 pages already on the ledger; the ledger's first page
  stored 1,543 B. The bytes grow slowly with the ledger's tree, so this is
  what was measured, not a bound.
- `Erase` refunds the bytes it frees, which is about what the page cost but
  depends on the tree's shape at that moment: a page can free a little more
  or less than it stored. Only the page's owner can erase it.
- Deploying it took 1,868,000 ugnot of deposit, paid once by the deployer.
- `Sign` costs the same for every record: it asks the world's typed reads,
  not `PlayerJSON`. For the hostile record of `fixtures/lookalike/v1` it
  took 8.03M gas.
- A page lists at most `MaxRooms` (32) rooms.

## Where it works

Only on a world with typed reads: the world in this repository. `Sign`
calls `world.NameOf` and `world.Solved`, which the world on Onyx (commit
3b45dfc) does not have, so this package does not compile against it. On
that world, `passport/v1` answers `Holds` from the world's JSON.

## Deploying it

The world in this repository first, then this package. The room registers
itself at deploy time, owned by the deployer, and as scenery it is listed
at once. The ledger works without a way into the room, and a way in only
shows players a room where there is nothing to do, so leave it undug until
a client can sign and a steward has read `Sign` and `Erase`. Then a way in
is dug with `world.Dig`: by the owner of the room it leaves from, or by the
Registry's owner from an open room (world/v1 build.gno, `Dig`).
`tools/reads/measure.mts` digs `ledger` from the Portal Hall with the
launch key: `Dig("portalhall", "ledger", "registry", "out")`.
