# The Lost Index and the Keystone Vault

Four rooms that make a second quest after the Star Chart, and a room that
counts realms. All five are live on Onyx since 14 December 2026, listed by
the stewards and dug in by `tools/extras.sh -n onyx arc`; none is on
mainnet. This file gives the calls that deploy, list and dig them, what
each room trusts, and what each command cost on a local chain.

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
  read. The solve sends no echo: the world's own line, "<name> solved The
  Glass Room.", tells the others in the room.
- **The Archivist's Door.** It needs the Star Chart's chart. The Archivist
  asks three of twelve questions, chosen per player from sha256(room path |
  player address). Each question names the launch room that holds the answer
  in plain text: the commons, the library, the tinker's workshop or the
  observatory. The archive's test walks those rooms and checks that every
  answer is in what they say (`pins` and the transcript in
  `archive_test.gno`), against both this repository's launch rooms and
  Onyx's. `answer <words>` answers, and up to two words may come before the
  answer (`answer faintly of stone`). The answer typed alone answers too, but
  only exactly. Once a player has answered all three, the door stays open to
  them even if they no longer carry the chart.
- **The Lightwell.** `read` shows the carving: WHAT THE LIGHT CARRIES,
  GLASS WILL SHOW. `read light` says that starlight is every colour at once
  and looks only white to plain eyes. A player holds glass in the light
  (`hold lens in light`, `hold shard in light`). When the command names a
  true lens and a look-alike, the true one is held up. The page is written
  only for a player who carries a reader's mark. If they don't, the room
  says the page writes only for a reader.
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
  outside builder with four rooms opens the third seal, and so would rooms
  the Warren's own team deployed under another namespace. The first player
  to open a seal wakes its stone for everyone (a scene change).

## Deploy, list and dig

All of these calls are signed by the launch key, which owns the launch
rooms. That key must also deploy the five rooms: a `back` exit needs the
digger to own the room it leads into. Each room registers unlisted, because
it has code. Nobody can walk or dig into it until the stewards list it.
List the arc only when all four of its rooms are live, so that no way in
leads to a room that is missing.

Name the five rooms by path, never by slug. Slugs are first come, first
served, and only the launch rooms have theirs kept for them. If a stranger
registers a room whose slug is `vault` first, the Warren's vault gets
`vault-2`, and `Propose("list", "vault", …)` would list the stranger's room.
On Onyx on 14 December 2026 no room had any of the five slugs.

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
   Propose("list", "gno.land/r/nym-warren001/rooms/glass/v1", "<reason>")
   Propose("list", "gno.land/r/nym-warren001/rooms/archive/v1", "<reason>")
   Propose("list", "gno.land/r/nym-warren001/rooms/lightwell/v1", "<reason>")
   Propose("list", "gno.land/r/nym-warren001/rooms/bindery/v1", "<reason>")
   Propose("list", "gno.land/r/nym-warren001/rooms/vault/v1", "<reason>")
   ```

3. Dig them in, on `gno.land/r/nym-warren001/world/v1`, after the Portal
   Hall's wings ([rooms-weekly.md](rooms-weekly.md)). The Glass Room's
   portal is not a compass direction, so the world places the room in the
   first free cell around the hall. Dug before the wings, it takes the west
   wing's cell (-1, 1), and the west wing then lands at (-2, 0), away from
   the hall. Dug after them, it lands at (-1, 2). Both orders were played in
   a gno test with the launch layout; with the wings first, the cells are
   Glass Room (-1, 2), Archivist's Door (2, -1), Lightwell (2, -2), Bindery
   (1, -3) and Keystone Vault (0, -2), and no other room moves.

   ```
   Dig("portalhall", "glass", "gno.land/r/nym-warren001/rooms/glass/v1", "out")
   Dig("library", "down", "gno.land/r/nym-warren001/rooms/archive/v1", "up")
   Dig("gno.land/r/nym-warren001/rooms/archive/v1", "north", "gno.land/r/nym-warren001/rooms/lightwell/v1", "south")
   Dig("gno.land/r/nym-warren001/rooms/glass/v1", "north", "gno.land/r/nym-warren001/rooms/lightwell/v1", "glass")
   Dig("gno.land/r/nym-warren001/rooms/lightwell/v1", "up", "gno.land/r/nym-warren001/rooms/bindery/v1", "down")
   Dig("commons", "east", "gno.land/r/nym-warren001/rooms/vault/v1", "west")
   ```

   The Glass Room's north exit and the archive's north exit are doors
   that the rooms themselves keep shut. The other exits are open.

   Every `from` exit above was free on Onyx on 14 December 2026: the portal
   hall had only `north`, the commons only `south`, and the library `west`
   and `up`. No other plan in this repository digs `glass` from the portal
   hall, `down` from the library or `east` from the commons, except one
   local measurement: `tools/reads/measure.mts` digs a `glass` portal from
   the portal hall to its look-alike fixture. On a local chain where that
   script has run, the Glass Room's `Dig` is refused ("portalhall already
   has an exit glass"); where the arc was dug first, the script skips its
   own dig, and its players' `glass` leads into the Glass Room rather than
   the look-alike. On a local chain the e2e seed also takes the portal
   hall's `east`, `west` and `mirror`.

## What it cost on a local chain

Measured on 14 December 2026, with the code as it is in this repository.
The chain was a fresh gnodev v1.8.1, started with
`web/e2e/support/dev-node.ts` (tools/launch.sh, then the e2e seed) on
chain-id `dev`. The calls above were sent with gnokey, signed by test1 (the
local launch key), with the paths as written. Then fresh funded keys
played the rooms: wren the explorers' way and all three seals, piper the
code readers' way, longname and near16 (16-letter names) the Glass Room,
finch the first seal, and moth was refused everywhere. Gas is `GAS USED`;
storage is gnokey's `STORAGE DELTA` and `STORAGE FEE` (100 ugnot per byte).
Nothing here was measured on Onyx or mainnet.

Deploy, without tests:

| Room | Gas | Storage | Deposit |
|---|---|---|---|
| glass | 37,395,948 | 15,351 bytes | 1,535,100 ugnot |
| archive | 42,511,738 | 18,378 bytes | 1,837,800 ugnot |
| lightwell | 35,698,346 | 14,661 bytes | 1,466,100 ugnot |
| bindery | 38,520,843 | 17,217 bytes | 1,721,700 ugnot |
| vault | 37,940,267 | 15,562 bytes | 1,556,200 ugnot |

That is 8,116,900 ugnot of deposit for the five rooms.

- Each `Propose("list", …)`: 14,785,135 to 15,239,314 gas, 240 to 327
  bytes (24,000 to 32,700 ugnot).
- Each `Dig` that places a room and adds two exits: 14,290,850 to
  17,089,183 gas, 4,038 to 4,058 bytes (403,800 to 405,800 ugnot).
- `Dig(glass, "north", lightwell, "glass")`, between two rooms already
  placed: 12,024,080 gas and 1,073 bytes.

Visitor commands. Each room's costliest commands are listed; every refusal
stored 0 bytes:

| Room | Command | Gas | Storage | Deposit |
|---|---|---|---|---|
| glass | `whisper <first> <second>`: first solver, 16-letter name, nine rooms entered before with no flag set | 11,078,272 | 2,870 bytes | 287,000 ugnot |
| glass | `whisper <first> <second>`: 16-letter name, three rooms entered before | 11,127,528 | 2,201 bytes | 220,100 ugnot |
| glass | `whisper <first> <second>`: 5-letter name, three rooms entered before | 11,147,610 | 2,168 bytes | 216,800 ugnot |
| glass | a wrong whisper, `n` at the shut door, `read`, `read book` | 7,660,170 to 8,280,086 | 0 | 0 |
| archive | `talk to archivist`, a wrong answer, `n` at the shut door | 8,029,866 to 8,967,129 | 0 | 0 |
| archive | first right answer | 10,079,982 | 449 bytes | 44,900 ugnot |
| archive | second right answer | 9,574,784 | 44 bytes | 4,400 ugnot |
| archive | third right answer (gives the card) | 11,987,559 | 1,416 bytes | 141,600 ugnot |
| lightwell | `hold shard in light`: first solver, 16-letter name | 12,300,337 | 1,912 bytes | 191,200 ugnot |
| lightwell | `hold lens in light` (gives the page) | 13,091,366 | 1,523 bytes | 152,300 ugnot |
| lightwell | `hold lens in light` again | 9,655,083 | 0 | 0 |
| bindery | `bind page`: first solver, 16-letter name | 13,046,806 | 1,887 bytes | 188,700 ugnot |
| bindery | `bind page`, five realms named | 14,354,874 | 1,564 bytes | 156,400 ugnot |
| bindery | `read index`, `bind page` again | 9,588,963 to 9,914,375 | 0 | 0 |
| vault | `present`, first seal, wakes stone 1 | 14,453,635 | 1,752 bytes | 175,200 ugnot |
| vault | `present`, first seal, stone already awake | 11,562,654 | 1,363 bytes | 136,300 ugnot |
| vault | `present`, second seal, wakes stone 2 | 14,581,648 | 1,051 bytes | 105,100 ugnot |
| vault | `present`, third seal, wakes stone 3, solves the room | 15,391,866 | 1,426 bytes | 142,600 ugnot |
| vault | `present` refused, `read`, `read seals`, `x seals` | 8,015,566 to 10,147,294 | 0 | 0 |
| moves | walking into an arc room (25 measured) | 8,574,751 to 12,562,701 | up to 319 bytes | up to 31,900 ugnot |

In all, 171 transactions by the players and the outside key went through
and none failed, counting joins, the Star Chart and the stalls. The most gas
a player's command used was 15,391,866 (the third seal). Four commands used
over 15M gas: the third seal, the observatory's `dial` (15,283,751 and
15,295,485) and a climb from the library up into the observatory
(15,330,050). No player's command reached 20M.

**What a reply stores depends on the player too.** Measured on the same
kind of chain, the same reply stores about 58 bytes more for every room the
player entered before any room first set a flag for them (the world keeps
one flag slot per room a player has entered, and fills them in when the
first flag is set), 3 to 5 bytes more per letter of the player's name, and
310 to 325 bytes more for a room's first solver. This is the world's
bookkeeping, not the arc's: the library's riddle, a launch room, stored
2,347 bytes after two rooms and 2,697 after eight. The Glass Room's solve
gives an item, sets a flag and solves the room, and a code reader may reach
it with no flag set anywhere, so it is the arc's costliest reply: 2,870
bytes (287,000 ugnot) in the worst case measured. By those rates, a first
solver with a 16-letter name who entered twelve or more rooms before the
Glass Room, with no flag set, would store more than 0.3 GNOT there, and a
later solver seventeen or more. The client asks the player before sending
a command that stores more than 0.3 GNOT (`DEPOSIT_CONFIRM_UGNOT` in
`packages/session-signer`), and every transaction it signs carries a
0.5 GNOT deposit cap (`MAX_DEPOSIT`). Without the echo it used to send, the
solve stores 104 to 121 bytes less.

The second and third seals were opened on the same chain with four stalls,
deployed for the measurement only. A fresh key deployed them under its own
address namespace (`gno.land/r/<address>/stallN/v1`) from
`fixtures/outsider`, with the owner set to that key. test1 listed them by
path, and the key dug the first in from the portal hall (an open room gives
each builder one exit) and chained the other three from it. Each stall's
deploy used 29,523,558 to 31,372,372 gas and 13,211 to 13,245 bytes.

vm/qeval on the same chain returned `First` for any address, and also
returned the Archivist's unexported `asked` and `question`, answers
included. So a code reader can get the answers without the walk: the
questions are a walk for players, not a secret. Nothing returns the Glass
Room's second word.

## Against Onyx

The five rooms and the fixtures were copied outside the repository, with an
empty `gnowork.toml`. Each room's copy ran `gno mod download
-remote-overrides gno.land=https://rpc.onyx.testnets.gno.land:443`, which
fetched the kit, templates, kittest, world and launch rooms that Onyx runs.
`gno test` and `gno lint` then passed on every package (gno v1.8.1,
14 December 2026). The code ran in gno v1.8.1's VM on this machine, not on
an Onyx node.

## Limits

- All five rooms are the Warren team's own, listed by the team's council.
  The vault's later seals wait on other builders, and none exists yet.
- Players can share answers. The Archivist's per-player questions only make
  this slower. Anyone who reads the Glass Room's code can work out both of
  its words for any address, and could publish a calculator for them.
- `give` lends items. A player can hand a card, shard or seal to another
  player, and the Lightwell and the vault count what is carried, not who
  earned it.
- A player who leaves and joins again starts with no flags, so the rooms'
  one-per-player items (shard, page, index, seals) can be had again that way.
- The Archivist's answers live in the launch rooms' words. The launch rooms
  are frozen, and the `pins` test fails if their text ever changes.
- A reply's deposit grows with how many rooms the player entered before
  their first flag (above). In a world of many rooms, the Glass Room's first
  solve can pass 0.3 GNOT, and the client then asks first.
