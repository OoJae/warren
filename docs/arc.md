# The Lost Index and the Keystone Vault

Four rooms that make a second quest after the Star Chart, and a room that
counts realms. None of them is deployed. This file gives the calls that
would deploy, list and dig them, what each room trusts, and what each
command cost on a local chain.

| Room | Path | Trusts | Gives |
|---|---|---|---|
| The Glass Room (`glass`) | `gno.land/r/nym-warren001/rooms/glass/v1` | nothing: two words, different for every player | a `shard` (glass shard) |
| The Archivist's Door (`archive`) | `gno.land/r/nym-warren001/rooms/archive/v1` | a `chart` minted by `rooms/observatory/v1` | a `card` (reader's card) |
| The Lightwell (`lightwell`) | `gno.land/r/nym-warren001/rooms/lightwell/v1` | a reader's mark: a `card` from `rooms/archive/v1` or a `shard` from `rooms/glass/v1`; and glass: a `lens` from `rooms/tinker/v1` or a `shard` from `rooms/glass/v1` | a `page` (page of starlight) |
| The Bindery (`bindery`) | `gno.land/r/nym-warren001/rooms/bindery/v1` | a `page` from `rooms/lightwell/v1` | an `index` (index of makers) that names every realm behind what the player carries |
| The Keystone Vault (`vault`) | `gno.land/r/nym-warren001/rooms/vault/v1` | the number of different realms behind what the player carries | a copper, silver and gold `seal`, one per command |

Every check is by issuer path: the world stamps each item with the realm
that minted it, and no room can forge that stamp. A look-alike from another
realm (the test fixture `fixtures/mimic/v1` sells a chart, lens, card, page
and shard) is refused everywhere, and each refusal says so.

## The two ways in

```
portal hall --glass-->  Glass Room       --north-->  Lightwell  --up---->  Bindery
            <--out----                   <--glass--             <--down--
library     --down--->  Archivist's Door --north-->  Lightwell
            <--up-----                   <--south--
commons     --east--->  Keystone Vault
            <--west---
```

- **Explorers** finish the Star Chart (library, tinker, observatory), go down
  from the library to the Archivist's Door, and answer three questions about
  the launch rooms. The card and the tinker's lens let the Lightwell write
  their page.
- **Code readers** go through the Glass Room, off the portal hall. Its
  door is marked FOR THOSE WHO READ CODE. It is not on the Star Chart's way and
  nothing else needs it. Its shard counts as both the reader's mark and the
  glass at the Lightwell.
- Both ways meet at the Lightwell, then go up to the Bindery. The index it
  gives names every realm the player's items came from, by path: the Star
  Chart's rooms and the Archivist's Door for one player, the Glass Room for
  another, and any outside builder's room whose items they carry.

## How each room is solved, and where it says so

- **The Glass Room.** The door wants `whisper <first> <second>`. The first
  word is one of 16 colours, picked by the first byte of
  sha256(room path | player address). The exported function `First` returns
  it, and anyone can evaluate `First` with vm/qeval:
  `gnokey query vm/qeval -remote <rpc> -data 'gno.land/r/nym-warren001/rooms/glass/v1.First(address("g1..."))'`.
  The second word is the last five characters of the player's address,
  reversed. Five is the length of the room's folder name (`glass`). It is
  worked out inline in the handler, so no function returns it and vm/qeval
  cannot evaluate it. A player gets it by reading the code (`@source`, or
  gnoweb's `$source` view). There are 32^5 = 33,554,432 possible second
  words, so finding one by simulating whispers would take up to that many
  simulations. The etching, the book and the blurb say that the clue is the
  room's own code. This is the only room in the arc that needs code to be
  read.
- **The Archivist's Door.** It needs the Star Chart's chart. The Archivist
  asks three of twelve questions, chosen per player from sha256(room path |
  player address). Each question names the launch room that holds the answer
  in plain text: the commons, the library, the tinker's workshop or the
  observatory. The archive's test walks those rooms and checks that every
  answer is in what they say (`pins` and the transcript in
  `archive_test.gno`), against both this repository's launch rooms and
  Onyx's. `answer <words>` answers, and so does the answer typed alone.
- **The Lightwell.** `read` shows the carving: WHAT THE LIGHT CARRIES,
  GLASS WILL SHOW. `read light` says that starlight is every colour at once
  and looks only white to plain eyes. A player holds glass in the light
  (`hold lens in light`, `hold shard in light`). The page is written only for
  a player who carries a reader's mark. If they don't, the room says the page
  writes only for a reader.
- **The Bindery.** The card pinned to the press says what to do:
  `bind page`. `read index` lists the realms again whenever it is read.
- **The Keystone Vault.** The plaque says what each seal wants: things made
  in three realms, then two realms outside `gno.land/r/nym-warren001`, then
  four. `present` opens one seal per command. Every reply says how many realms
  the player carries and how many of them are outside the namespace. The
  Star Chart's three items open the first seal. The second and third stay
  shut, and the room says so, until other builders deploy rooms outside the
  namespace and the player carries what those rooms make. The vault counts
  realms (issuer paths), not builders: it does not call `RoomOwner`, so one
  outside builder with four rooms opens the third seal. The first player to
  open a seal wakes its stone for everyone (a scene change).

## Deploy, list and dig

All of these calls are signed by the launch key, which owns the launch
rooms. That key must also deploy the five rooms: a `back` exit needs the
digger to own the room it leads into. Each room registers unlisted, because
it has code. Nobody can walk or dig into it until the stewards list it.
List the arc only when all four of its rooms are live, so that no way in
leads to a room that is missing.

1. Deploy each room without its tests, as `tools/deploy.sh -T` does
   (gnoweb then shows no tests beside the code):

   ```
   gnokey maketx addpkg -pkgpath gno.land/r/nym-warren001/rooms/glass/v1     -pkgdir gno/r/nym-warren001/rooms/glass/v1     ...
   gnokey maketx addpkg -pkgpath gno.land/r/nym-warren001/rooms/archive/v1   -pkgdir gno/r/nym-warren001/rooms/archive/v1   ...
   gnokey maketx addpkg -pkgpath gno.land/r/nym-warren001/rooms/lightwell/v1 -pkgdir gno/r/nym-warren001/rooms/lightwell/v1 ...
   gnokey maketx addpkg -pkgpath gno.land/r/nym-warren001/rooms/bindery/v1   -pkgdir gno/r/nym-warren001/rooms/bindery/v1   ...
   gnokey maketx addpkg -pkgpath gno.land/r/nym-warren001/rooms/vault/v1     -pkgdir gno/r/nym-warren001/rooms/vault/v1     ...
   ```

2. List them, on `gno.land/r/nym-warren001/stewards/v1`. The launch council
   has one steward and a threshold of 1, so each proposal runs at once. With
   a higher threshold, the other stewards `Approve(id)`.

   ```
   Propose("list", "glass", "<reason>")
   Propose("list", "archive", "<reason>")
   Propose("list", "lightwell", "<reason>")
   Propose("list", "bindery", "<reason>")
   Propose("list", "vault", "<reason>")
   ```

3. Dig them in, on `gno.land/r/nym-warren001/world/v1`. Every `from` exit
   below is free on the launched world. On the local chain the launch
   leaves the library with `west` and `up`, the commons with `south`, and
   the portal hall with `north` plus the e2e seed's `east`, `west` and
   `mirror`.

   ```
   Dig("portalhall", "glass", "glass", "out")
   Dig("library", "down", "archive", "up")
   Dig("archive", "north", "lightwell", "south")
   Dig("glass", "north", "lightwell", "glass")
   Dig("lightwell", "up", "bindery", "down")
   Dig("commons", "east", "vault", "west")
   ```

   The Glass Room's north exit and the archive's north exit are doors
   that the rooms themselves keep shut. The other exits are open.

## What it cost on a local chain

Measured on 14 December 2026. The chain was a fresh gnodev v1.8.1, started
with `npm run node:dev -w @warren/web` (tools/launch.sh and then the e2e
seed) on chain-id `dev`. The calls above were sent with gnokey, signed by
test1 (the local launch key). Then three fresh funded keys played the rooms:
wren took the explorers' way, piper the code readers' way, and moth was
refused. Gas is `GAS USED`; storage is gnokey's `STORAGE DELTA` and
`STORAGE FEE` (100 ugnot per byte). Nothing here was measured on Onyx or
mainnet.

Deploy, without tests:

| Room | Gas | Storage | Deposit |
|---|---|---|---|
| glass | 37,182,272 | 15,351 bytes | 1,535,100 ugnot |
| archive | 41,787,241 | 18,310 bytes | 1,831,000 ugnot |
| lightwell | 35,281,833 | 14,661 bytes | 1,466,100 ugnot |
| bindery | 38,437,030 | 17,217 bytes | 1,721,700 ugnot |
| vault | 37,856,454 | 15,562 bytes | 1,556,200 ugnot |

That is 8,110,100 ugnot of deposit for the five rooms. Simulating each
deploy with its tests included gave 45,964,950 to 55,491,147 gas, and
storage within 54 bytes of the deploy without tests.

- Each `Propose("list", …)`: 15,838,218 to 16,328,265 gas, 201 to 299
  bytes (20,100 to 29,900 ugnot).
- Each `Dig` that adds two exits: 16,485,461 to 17,947,969 gas, 4,038 to
  4,058 bytes (403,800 to 405,800 ugnot).
- `Dig("glass", "north", "lightwell", "glass")`: 14,215,327 gas and 1,073
  bytes.

Visitor commands. Each room's costliest commands are listed; every refusal
stored 0 bytes:

| Room | Command | Gas | Storage | Deposit |
|---|---|---|---|---|
| glass | `whisper <first> <second>` (first solver, gives the shard) | 11,071,975 | 2,587 bytes | 258,700 ugnot |
| glass | a wrong whisper, `n` at the shut door, `read` | 7,625,416 to 8,220,121 | 0 | 0 |
| archive | `talk to archivist`, a wrong answer, `n` at the shut door | 8,009,089 to 8,880,224 | 0 | 0 |
| archive | first right answer | 9,837,748 | 449 bytes | 44,900 ugnot |
| archive | third right answer (gives the card) | 12,006,400 | 1,416 bytes | 141,600 ugnot |
| lightwell | `hold lens in light` (gives the page) | 12,957,183 | 1,844 bytes | 184,400 ugnot |
| bindery | `bind page` (gives the index) | 14,223,692 | 1,858 bytes | 185,800 ugnot |
| bindery | `read index` | 9,556,929 to 9,894,231 | 0 | 0 |
| vault | `present`, first seal, wakes stone 1 | 14,432,890 | 1,744 bytes | 174,400 ugnot |
| vault | `present`, first seal, stone already awake | 11,685,471 | 1,357 bytes | 135,700 ugnot |
| vault | `present`, second seal, wakes stone 2 | 14,565,952 | 1,055 bytes | 105,500 ugnot |
| vault | `present`, second seal, stone already awake | 11,981,047 | 987 bytes | 98,700 ugnot |
| vault | `present`, third seal, wakes stone 3, solves the room | 15,376,250 | 1,426 bytes | 142,600 ugnot |
| vault | `present` refused, `read`, `read seals` | 7,989,769 to 10,065,471 | 0 | 0 |
| moves | walking into an arc room (18 measured) | 8,587,064 to 12,542,560 | up to 303 bytes | up to 30,300 ugnot |

In all, 118 visitor transactions went through and none failed, counting
joins, the Star Chart and the stalls. The most gas any of them used was
15,376,250 (the third seal), and the most deposit was 258,700 ugnot (the
Glass Room's first solve): under 20M gas, and under the 0.3 GNOT of
deposit at which the client asks the player first. Three commands used over 15M gas: the third seal, the
observatory's `dial` (15,265,625) and a walk up into the library
(15,313,261).

The second and third seals were opened on the same chain with four stalls,
deployed for the measurement only. A fresh key deployed them under its own
address namespace (`gno.land/r/<address>/stallN/v1`) from
`fixtures/outsider`, with the owner set to that key. test1 listed them, and
the key dug them in from the portal hall. Each stall's deploy used
29,439,031 to 31,288,351 gas and 13,203 to 13,240 bytes.

vm/qeval on the same chain returned `First` for any address, and also
returned the Archivist's unexported `asked` and `question`, answers
included. So a code reader can get the answers without the walk: the
questions are a walk for players, not a secret. Nothing returns the Glass
Room's second word.

## Against Onyx

The five rooms and the fixtures were copied outside the repository. Each
copy ran `gno mod download -remote-overrides
gno.land=https://rpc.onyx.testnets.gno.land:443`, which fetched the kit,
templates, kittest, world and launch rooms that Onyx runs. `gno test` and
`gno lint` then passed on every package (gno v1.8.1, 14 December 2026). The
code ran in gno v1.8.1's VM on this machine, not on an Onyx node.

## Limits

- All five rooms are the Warren team's own, listed by the team's council.
  The vault's later seals wait on other builders, and none exists yet.
- Players can share answers. The Archivist's per-player questions only make
  this slower.
- `give` lends items. A player can hand a card, shard or seal to another
  player, and the Lightwell and the vault count what is carried, not who
  earned it.
- The Archivist's answers live in the launch rooms' words. The launch rooms
  are frozen, and the `pins` test fails if their text ever changes.
