# The annex: four rooms that need their own decision

`gno/r/nym-warren001/annex/*/v1` holds four rooms that each bend a rule the
launch rooms keep. None is in `tools/launch.sh`, none is deployed on Onyx or
mainnet, and each needs its own decision before anyone deploys, lists or digs
it. They live outside `rooms/` because the Workshop's test lints every room
there and expects no findings; three of these have findings (below).

| Room | Path | What it does | Rule it bends | Meant for |
|---|---|---|---|---|
| The Mural | `annex/mural/v1` | A 32 × 7 wall; `paint <column> <row> <colour>` paints one tile for everyone; an SVG of it on gnoweb | 2, by its letter: the handler writes its own realm, at zero net bytes | Onyx first, once the code check below is settled |
| The Alcoves | `annex/alcoves/v1` | Up to 24 short rooms that players write in one command (`carve <name> <words>`), marked player-written and unreviewed wherever they appear | 3 and 4: text no steward read, which changes after review | Onyx only, once the code check below is settled |
| The Strongbox | `annex/bounty/v1` | Pays 0.1 GNOT from its own realm to each of the first five players who open it with a star chart and their own combination; the opening command's own fee and deposit (about 0.03 GNOT) come out of the winner's side | 2, by its letter (zero net bytes); imports `chain/banker` | Onyx only, once the code check below is settled |
| The Hatch | `annex/hatch/v1` | A trapdoor that opens for a player whom an outside world, another team's, has a record of; for now it imports a placeholder in that world's place | none of the four; it is made to import another team's realm | Not to be deployed, dug or listed on any public chain until that world's author agrees |

Each package's doc comment says the same at more length. The hatch imports
the test fixture `fixtures/elsewhere/v1`, a made-up outside world written
from scratch for its tests, as a placeholder: once the outside world's
author agrees, that world's package path replaces the fixture's, and the
tests should then be run against its code. The fixture is never deployed,
and neither is the hatch.

**The hatch.** Deploying it is already putting it up: the deploy registers
the room with the world (unlisted, in the world's changelog) and puts its
source, which imports the outside world and names it in its texts, on
chain. So the hatch is not to be deployed on Onyx, mainnet or any other
public network, let alone dug or listed, until that world's author has
agreed. (With the placeholder import it would not deploy at all: the
fixture is on no chain.) Local development chains are fine; the figures
below come from one, where it was deployed and never listed or dug.

## Before any of them is listed: the code check

The web client runs the Workshop's room lint (`web/src/build/lint.ts`) on
every deployed room's panel, with the room's deployed source. On these rooms
it finds errors, so their panels would show an ember badge next to the
room's review status:

| Room | Badge | Findings |
|---|---|---|
| mural | Code check: 1 error, 0 warnings | `owner-can-change` (`Repaint`, mural.gno:143) |
| alcoves | Code check: 2 errors, 0 warnings | `visitor-pays` (`handle` writes `hall`, alcoves.gno:135), `owner-can-change` (`Erase`, alcoves.gno:233) |
| bounty | Code check: 1 error, 0 warnings | `visitor-pays` (`open` writes `paid`, bounty.gno:196) |
| hatch | Code check: nothing found | none (notes only) |

`tools/rooms-measure/lint.spec.mts` checks these verdicts (`lintRoom` on
gnomod.toml and the non-test .gno files, signer the test owner), both
before a deploy and as a deployed room (`deployed: true`); the results are
the same either way.

`visitor-pays` lets through a visitor's write to one element of an array of
numbers or bools, when the measurements below say it stores nothing. The
mural's paint is one (`canvas[i] = b`, a `[224]byte` that init fills, and
no other write in the package), so the mural no longer has that error. The
alcoves (`[24]string`) and the strongbox (`[5]string`) write strings. Each
pads every slot to one length (212 and 61 bytes), and on a local chain
their realms stored 0 bytes on every visitor command (below). But a string
element is stored at its length (+32 bytes for 32 more, below), and the lint
cannot read that the padding holds, so their errors stay; the message says
why. The `owner-can-change` findings are true: `Repaint` and `Erase` are the
moderation these rooms have; each emits an event and takes the owner's main
key. None of the three should be listed while the client shows these
errors, unless whoever governs listing decides to list it with the badge
showing and says why in the listing reason.

### What a write to one element of a package-level array stores

Measured on gno 1.8.1 with a scratch realm (not in the repository): the
filetests' `// Storage:` line for the first transaction after the deploy,
and three rounds of one-write transactions on a local gnodev. Bytes are what
the scratch realm stored in that transaction.

| Write | First transaction | Later ones |
|---|---|---|
| a number or a bool (`[N]byte`, `[N]int`, every other size of int, uint and float, `[N]bool`, named types of these), by `=`, `+=` or `++`, any value, into an array init wrote an element of | 0 | 0 |
| the same, into an array init never wrote (or wrote only in an `if` it did not take) | 10 | 0 |
| the same, after new objects in the realm pushed its object counter past 127 | 1 or 2, once | 0 |
| a string of the same length | 0 | 0 |
| a longer or shorter string | +32 for 32 bytes more, -1 for 1 fewer | the same |
| `[4][8]byte`: an element of a row init never wrote | 5 | 0 |
| a field of a struct element init never wrote | 5 | 0 |
| the whole array, a whole row, or a whole struct element (a new object each time) | -5 or -3 | 0 to +2 |
| a pointer, a slice or an interface where there was none, in an array init never wrote | 358, 326, 36 | |

The 10, 5 and 1 or 2 bytes are not the element: an object stores 5 bytes
more (its ModTime and last size) the first time it is saved again after it
was made, and its ModTime is the realm's object counter, a varint that
grows a byte at 128 and 16,384. So `visitor-pays` lets a visitor's
`v[i] = …` (or `+=`, `++`, `--`) through only when v is a package-level
array of fixed length whose elements are numbers or bools (names the
package declares followed); init writes an element of v in its own body, or
in a `for … range v`, before any return; and every write to package state
the lint can see (functions, methods and init) is such a write, with no
package variable used through a method or a pointer and no function kept in
one. Anything else is flagged as before, and the message says which of
these failed.

## Measured on a local chain

A fresh local gnodev v1.8.1 (RPC 36557), with the Warren launched by
`tools/launch.sh` (as `web/e2e/support/chain.ts`'s `launchWorld` runs it)
from this branch, 2026-12-14. Gas is gas used; bytes are what the
transaction stored, by realm (100 ugnot a byte). Every command here was sent
with a fixed fee of 1 GNOT, so that nothing ran short; the web client asks
for 1.2 × the simulated gas + 500k at 1 ugnot per 1,000 gas, which is the fee
used below where a fee matters. The Mural, the Alcoves and the Strongbox
were listed by the stewards (the council is the launch key alone on a local
chain) and dug from the portal hall. The hatch was deployed and neither
listed nor dug, after a scratch copy of another team's world (its code
downloaded from Onyx with read-only queries) at that world's own path, on
that local chain only. The hatch then imported that world directly and
named it in its texts; it now imports the placeholder, so its deploy
figures below are for that earlier source.

Deploying each (gnomod.toml and the non-test files):

| Room | Gas | Bytes stored (room + world) | Deposit |
|---|---|---|---|
| mural | 41,030,636 | 10,279 + 10,068 | 2.03 GNOT |
| alcoves | 50,328,334 | 21,455 + 10,344 | 3.18 GNOT |
| bounty | 50,652,138 | 17,163 + 10,129 | 2.73 GNOT |
| hatch | 47,655,221 | 7,852 + 10,427 | 1.83 GNOT |

The stewards accepted the Mural's listing reason as its doc comment gives it
(194 bytes, under their 200).

Commands (each a `Do` signed by the player's main key unless it says
otherwise; "world" is the world realm):

| Command | Gas | Stored |
|---|---|---|
| mural: `examine pots` (a plain reply) | 7,729,025 | 0 |
| mural: first `paint` by a player | 9,337,157 | world 937 B (the cooldown flag); mural 0 |
| mural: a paint while the brush is wet | 8,326,430 | 0 |
| mural: second paint, same player | 9,756,492 | world 44 B; mural 0 |
| mural: third paint | 9,977,606 | 0 |
| mural: `examine mural` | 8,106,513 | 0 |
| mural: `Repaint` of 4 tiles (owner, from a wallet) | 7,375,777 | 0 |
| mural: a paint refused ("Wait 10 more blocks"), then `Leave`, `Join`, the walk back and a paint five blocks later | 9,708,711 | world 937 B; mural 0 |
| alcoves: `carve`, a 31-byte line of ASCII | 11,493,304 | world 96 B; alcoves 0 |
| alcoves: `carve`, 160 bytes of ASCII | 14,675,052 | world 87 B; alcoves 0 |
| alcoves: `carve`, 160 bytes of `é` (a 170-byte command) | 22,259,051 | world 89 B; alcoves 0 |
| alcoves: `carve`, 276 bytes typed (150 characters of mixed CJK, Greek, accents and an emoji; a 286-byte command, of which the world keeps 200 and the alcove 160) | 29,521,281 | world 89 B; alcoves 0 |
| alcoves: `visit nook` | 8,924,848 | 0 |
| alcoves: `visit nook` and the same 160 bytes of `é` (a 171-byte command) | 19,204,149 | 0 |
| alcoves: `visit nook` and the same 276 bytes (a 287-byte command) | 26,171,424 | 0 |
| alcoves: `carve` of 53 bytes with a zero-width space, a zero-width joiner, a word joiner, a soft hyphen, a byte order mark and a line separator in it | 15,276,739 | world 91 B; alcoves 0 |
| alcoves: `read index`, 24 alcoves under 12-byte names | 9,524,005 | 0 |
| alcoves: `erase` of the writer's own alcove | 9,523,951 | world 71 B |
| alcoves: `erase` of another player's alcove by the owner | 12,051,464 | world 70 B |
| alcoves: `Erase` (writer, from a wallet) | 3,163,377 | 0 |
| bounty: `Fund` 0.5 GNOT (owner, from a wallet) | 7,089,714 | 0 |
| bounty: `read plate` without a chart | 8,643,368 | 0 |
| bounty: `read plate` with a chart | 10,765,618 | 0 |
| bounty: the right combination: the payout | 12,821,789 | world 110 B (the echo's log line); bounty 0 |
| bounty: the payout, signed by a session key | 13,471,003 | world 104 B; bounty 0 |
| bounty: the same again ("it has paid you already") | 8,779,144 | 0 |

With a full hall, the index names all 24 alcoves, eight to a line, and ends
with "visit <name> to step into one." (the world cuts a reply line at 280
bytes, and 24 names of 12 bytes come to 334). The alcove with invisible
characters came back as "Hidden words, softly, back and forth.", with none of
them in the reply or on the gnoweb page.

Over 20M gas: a carve of long non-ASCII text, 22.3M for 160 bytes of `é` and
29.5M for the 276-byte mixed text. Most of it is the world parsing the
command before the room sees it: `visit nook` costs 8.9M, and 10.3M more
with the 160 bytes of `é` after it (17.2M more with the mixed text), though
its handler reads none of it. The carve itself, against a `visit` with the
same text, is 3.1M (`é`) and 3.3M (mixed). Any room verb followed by that
much non-ASCII text costs as much; that part is the world's, not the
alcoves'. Every other annex command measured is under 15M.

### What a Strongbox winner clears

The opening command pays its own fee and storage deposit out of the
winner's balance. Measured on the payout above, signed by the main key, with
its fixed 1 GNOT fee: the winner's balance changed by -911,000 ugnot, which
is exactly the prize (100,000) less the fee (1,000,000) and the deposit
(11,000). At the web client's gas for it (1.2 × 12,821,789 + 500k) the fee
is 15,887 ugnot, so a winner who plays in the web client clears 73,113 ugnot
(0.073 GNOT) of the 0.1 GNOT prize. The plate says "about 0.03 GNOT" for
the fee and deposit and "about 0.07 GNOT" for what is left. Someone who
signs with a higher fixed fee, as a script might, clears less, and with a
fee over about 0.09 GNOT, nothing.

Before this was measured, the payout also marked the room solved and showed
the chest open: it stored 923 B in the world and used 15.5M gas, a 92,300
ugnot deposit and a 19,125 ugnot fee, 111,425 ugnot against a 100,000 ugnot
prize, so the winner's balance fell. The payout now stores only the echo
the others in the room hear: no solve (about 430 bytes in a filetest) and no
scene change (about 390, for the first winner). Filetest z3 is z1 without
the dial, so the two show the payout's storage in tests too (108 B).

### The strongbox and session keys

A player joined with the main key, granted a session limited to the world
realm (`vm/exec:gno.land/r/nym-warren001/world/v1`, as the web client
grants), played the Star Chart quest with the session key and dialled their
combination with it. The strongbox paid the main address: its balance
changed by -910,400 ugnot, exactly the prize less the fixed fee and the
10,400 ugnot deposit. The prize always goes to the player's main address,
whatever key signed, so a session (even a stolen one) cannot send it
elsewhere. Allowing sessions is the safer choice: refusing them would only
push players to approve one more wallet transaction, and would not stop a
script, which can sign with a main key as easily.

### Owner actions refuse session keys

The world refuses a session key for every owner action, and so do these
rooms. With an unrestricted session (`*`) of the rooms' owner, on the same
chain:

| Call | Result |
|---|---|
| `Repaint(1, 2, "rgby")` on the mural | refused: "mural: a session key cannot repaint; sign with your main key" |
| `Erase("acc")` on the alcoves, from a wallet | refused: "alcoves: a session key cannot erase; sign with your main key" |
| `Do("erase den")` in the Alcoves, another player's alcove | the reply "A session key cannot erase someone else's alcove: sign with your main key." and nothing erased |
| `Fund` with 0.5 GNOT on the strongbox | refused: "bounty: a session key cannot fund the strongbox; sign with your main key" |
| `Withdraw` on the strongbox | refused: "bounty: a session key cannot withdraw; sign with your main key" |

The same calls with the owner's main key went through (the Repaint, the
erase and the Fund in the table above). A writer may still erase their own
alcove in the room with a session key.

### The mural's cooldown

The cooldown (16 blocks) is the player's world flag `last`, and `Leave`
deletes a player's flags. Measured: a paint refused because the brush was
wet ("Wait 10 more blocks"), then `Leave`, `Join`, two steps and the walk
back in, five blocks in all, and the next paint went through. So the
cooldown holds one account to a paint every 16 blocks only until it spends
two transactions (`Leave` and `Join`, and a new player record's deposit) to
start again; it does nothing against many accounts.

### The hatch's read

Measured against another team's world: its code, as deployed on Onyx, was
added to an earlier local chain beside a probe realm whose `Read(addr)`
returns the length of that world's `PlayerJSON(addr)` and whose
`Base(addr)` does the same without the read.

| That world's record of the address | `Read` gas | `Base` gas just before | The read |
|---|---|---|---|
| none (`null`) | 5,043,422 | 975,526 | 4,067,896 |
| fresh, 831 bytes of JSON | 21,299,252 | 976,580 | 20,322,672 |
| after 16 looks, a carved chamber and a step, 1,526 bytes | 34,168,239 | 976,580 | 33,191,659 |

About 18,500 gas a byte of record. On Onyx on 2026-12-14, that world's
players had records of 566 to 1,787 bytes (read with `vm/qeval`). These
are estimates, worked out and not measured through the world, because the
hatch was never dug: a plain room reply costs 8M to 9M gas, so `open hatch`
would cost about 12M refused and about 28M to 42M opened. 42M is no
ceiling. A record ends with the last scene that world showed the player,
whose length that world and its rooms set, not the hatch, so a long enough
record makes the read run out of gas; the command then fails and nothing
changes. The read runs once for each player let through (a world flag keeps
the answer: 818 bytes in a filetest) and on every refusal. A player who has
never been to that world must enter it first: on a local copy that stored
5,342 bytes (0.53 GNOT) for the first entrant and 6,276 bytes (0.63 GNOT)
for the second, in that world's realm.

Where it leads: the stair goes down the exit `down`, which the hatch's
owner digs to a room of the Warren they choose. Until then the hatch still
opens for a player that world knows, and says that the stair ends in rock.

The hatch's tests passed against that world's own code as well as against
the fixture: in a scratch copy of `gno/` with the fixture's files replaced
by that world's packages, `TestHatch`, `TestSteps` and the refusal filetest
passed, and the two filetests that enter the outside world differed only in
their gas goldens and that world's storage goldens. There, opening the
hatch cost 16.3M more gas than walking in (in gno test), against 5.0M with
the fixture. That run was made before the fixture moved to its placeholder
path; with the placeholder, the difference is 4.9M (filetests z1 and z2).

## Against Onyx

Onyx runs Warren at commit `3b45dfc`. Before this round of fixes (commit
`31f5885`), the four rooms were tested in a scratch workspace against Onyx's
kit, kittest, templates, world and launch rooms, downloaded from Onyx with
read-only queries: the mural's, alcoves' and strongbox's tests passed, but
for three of the mural's `// Gas:` goldens (Onyx's world used 0.1% to 0.5%
less gas). That has not been repeated for the code as it is now.

## What is still open

- **All three listed candidates.** The client's code check shows each with
  an error (above): the mural `owner-can-change`, the alcoves both rules,
  the strongbox `visitor-pays`. Each room's doc comment gives the same
  verdict and reason.
- **Mural.** Tiles can spell a short word; the cooldown slows one account,
  not many, and `Leave` and `Join` resets it. The owner's `Repaint` is the
  only moderation.
- **Alcoves.** Player text that no steward has read, changing after the
  room's review, contradicts "every room is reviewed". It is marked
  player-written and unreviewed in every reply and on gnoweb, and escaped,
  but marking is not review. Twelve accounts can fill all 24 slots, and the
  alcoves stay after their writers leave, until the writer or the owner
  erases them.
- **Strongbox.** A script can compute any combination from the public
  source; the quest's fees (0.26 GNOT on Onyx) are the gate. Addresses are
  not people: one person can hold many. A prize can read as paying for
  usage. It imports `chain/banker` and, to check `Fund`'s coins,
  `chain/runtime/unsafe`; whether mainnet's review would accept it was not
  tried. Its owner cannot withdraw before the last paying block (172,800
  blocks after deployment), even if the stewards unlist the room: the purse
  is locked until then (on the local chain above, a withdrawal before it was
  refused). Withdrawing after it was checked in review on another local
  chain, with a copy whose term was 25 blocks: refused before the close,
  the whole purse (300,000 ugnot) back after it, refused again once
  empty.
- **Hatch.** Its import of the outside world is a placeholder. Not to be
  deployed, dug or listed on any public chain until that world's author has
  agreed. Over 20M gas to open against a read like the one measured, with
  no upper bound; a player who has never entered that world cannot open it;
  and importing
  another team's realm gives their project a user it did not ask for. A
  small read on their side (has this address been here?) would cost a few
  million gas instead of tens.
