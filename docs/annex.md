# The annex: four rooms that need their own decision

`gno/r/nym-warren001/annex/*/v1` holds four rooms that each bend a rule the
launch rooms keep. None is in `tools/launch.sh`, none is deployed on Onyx or
mainnet, and each needs its own decision before anyone deploys, lists or digs
it. They live outside `rooms/` because the Workshop's test lints every room
there and expects no findings; three of these have findings by design (below).

| Room | Path | What it does | Rule it bends | Meant for |
|---|---|---|---|---|
| The Mural | `annex/mural/v1` | A 32 × 7 wall; `paint <column> <row> <colour>` paints one tile for everyone; an SVG of it on gnoweb | 2, by its letter: the handler writes its own realm, at zero net bytes | Onyx first; nothing stops mainnet |
| The Alcoves | `annex/alcoves/v1` | Up to 24 short rooms that players write in one command (`carve <name> <words>`), marked player-written and unreviewed wherever they appear | 3 and 4: text no steward read, which changes after review | Onyx only |
| The Strongbox | `annex/bounty/v1` | Pays 0.1 GNOT from its own realm to each of the first five players who open it with a star chart and their own combination | 2, by its letter (zero net bytes); imports `chain/banker` | Onyx only |
| The Hatch | `annex/hatch/v1` | A trapdoor that opens for a player whom Undercroft, another team's world, has a record of | none of the four; it imports another team's realm | Not to be dug or listed anywhere until Undercroft's author agrees |

Each package's doc comment says the same at more length. The test fixture
`fixtures/undercroft/v1` is a stand-in for Undercroft, written from scratch,
at Undercroft's package path, for the hatch's tests; it is never deployed.

## Measured on a local chain

A local gnodev v1.8.1 with the Warren launched by `tools/launch.sh` (through
`npm run node:dev`), 2026-12-14. Gas is gas used; bytes are what the
transaction stored, by realm (100 ugnot a byte). Three rooms were listed by
the stewards (the council is the launch key alone on a local chain) and dug
from the portal hall. The hatch was deployed but never listed or dug: its read
was measured through a small probe realm instead.

Deploying each (non-test files):

| Room | Gas | Bytes stored (room + world) | Deposit |
|---|---|---|---|
| mural | 40,502,135 | 10,125 + 10,040 | 2.02 GNOT |
| alcoves | 47,061,746 | 19,768 + 10,338 | 3.01 GNOT |
| bounty | 49,436,714 | 16,962 + 10,135 | 2.71 GNOT |
| hatch | 44,832,784 | 7,699 + 10,433 | 1.81 GNOT |

Commands (each a `Do` signed by the player; "world" is the world realm):

| Command | Gas | Stored |
|---|---|---|
| mural: `examine pots` (a plain reply) | 8,042,584 | 0 |
| mural: first `paint` by a player | 9,635,598 | world 937 B (the cooldown flag); mural 0 |
| mural: second paint, same player | 10,050,345 | world 44 B; mural 0 |
| mural: third paint | 9,737,391 | 0 |
| mural: `examine mural` | 8,420,072 | 0 |
| mural: `Repaint` of 4 tiles (owner, from a wallet) | 7,437,138 | 0 |
| alcoves: `carve`, a short line | 11,075,084 | world 91 B; alcoves 0 |
| alcoves: `carve`, 160 bytes of ASCII | 15,437,575 | world 99 B; alcoves 0 |
| alcoves: `carve`, 160 bytes of `é` | 21,863,144 | world 94 B; alcoves 0 |
| alcoves: `carve`, 160 bytes of mixed non-ASCII | 27,987,632 | world 91 B; alcoves 0 |
| alcoves: `visit` with 160 bytes of `é` after it (the world's parse; the room does nothing) | 18,208,026 | 0 |
| alcoves: `visit nook` | 8,823,403 | 0 |
| alcoves: `Erase` (writer, from a wallet) | 3,123,881 | 0 |
| bounty: `Fund` 0.5 GNOT (owner, from a wallet) | 7,057,870 | 0 |
| bounty: `read plate` with a chart | 11,344,512 | 0 |
| bounty: the right combination, signed by a session key: the payout | 15,520,747 | world 923 B (solve, chest state); bounty 0 |
| bounty: the same again ("it has paid you already") | 9,491,787 | 0 |

The carve figures are for the code as committed, deployed for the
measurement as a copy at `annex/alcoves2/v1`. Before the fix in
`3c4a267` a 160-byte ASCII carve cost 19,835,185 gas and a 160-byte `é`
carve 24,689,911.

Over 20M gas: a carve of 160 bytes of non-ASCII text, 21.9M to 28.0M. Most of
it is the world parsing the command before the room sees it: the same 160
bytes of `é` after `visit`, whose handler does nothing, cost 18.2M. Any room
verb followed by that much non-ASCII text costs as much; it is the world's
cost, not the alcoves'.

### The strongbox and session keys

A player joined and granted a session in one transaction, played the Star
Chart quest with the session key, and dialled their combination with the
same session key. The strongbox paid: the main account's balance rose by
exactly 100,000 ugnot once the transaction's fee (19,125 ugnot) and deposit
(92,300 ugnot) are added back. The prize always goes to the player's main
address, whatever key signed, so a session (even a stolen one) cannot send
it elsewhere. Allowing sessions is the safer choice: refusing them would only
push players to approve one more wallet transaction, and would not stop a
script, which can sign with a main key as easily.

### The hatch's read

Undercroft's own code, as deployed on Onyx, was added to the local chain
beside a probe realm whose `Read(addr)` returns `len(undercroft.PlayerJSON(addr))`
and whose `Base(addr)` does the same without the read.

| Undercroft's record of the address | `Read` gas | `Base` gas just before | The read |
|---|---|---|---|
| none (`null`) | 5,043,422 | 975,526 | 4,067,896 |
| fresh, 831 bytes of JSON | 21,299,252 | 976,580 | 20,322,672 |
| after 16 looks, a carved chamber and a step, 1,526 bytes | 34,168,239 | 976,580 | 33,191,659 |

About 18,500 gas a byte of record. A plain room reply costs 8M to 9M gas, so
`open hatch` would cost about 12M refused and about 28M to 42M opened. The
read runs once for each player let through (a world flag keeps the answer:
818 bytes in a filetest) and on every refusal. A player who has never been to Undercroft
must enter it first: on the local copy that stored 5,342 bytes (0.53 GNOT)
for the first entrant and 6,276 bytes (0.63 GNOT) for the second, in
Undercroft's realm.

## The room lint

`web/src/build/lint.ts`, run unchanged over each room (deployed and not):

| Room | Errors | Warnings |
|---|---|---|
| mural | `visitor-pays` (`handle` writes `canvas`), `owner-can-change` (`Repaint`) | 0 |
| alcoves | `visitor-pays` (`hall`), `owner-can-change` (`Erase`) | 0 |
| bounty | `visitor-pays` (`paid`) | 0 |
| hatch | 0 | 0 |

The lint reads text: it cannot tell a write in place to a fixed-size array,
which stores no new bytes, from one that grows. The measurements above show
the rooms' own realms storing 0 bytes on every visitor command. The
`owner-can-change` findings are true: `Repaint` and `Erase` are the
moderation these rooms have, and each emits an event.

## Against Onyx

Onyx runs Warren at commit `3b45dfc`. The four rooms were tested in a
scratch workspace against Onyx's kit, kittest, templates, world and launch
rooms, downloaded from Onyx with read-only queries. The mural's, alcoves'
and strongbox's tests pass, except three of the mural's `// Gas:` goldens:
Onyx's world uses 0.1% to 0.5% less gas. The hatch's transcript passes
against Undercroft's own code from Onyx, with its test changed to that
code's API (`Enter(cur)` takes no name, and there is no `Walk(note)`); its
two filetests that enter Undercroft differ in their gas and storage
goldens, which are the stand-in's.

## What is still open

- **Mural.** Tiles can spell a short word; the cooldown slows one account,
  not many. The owner's `Repaint` is the only moderation.
- **Alcoves.** Player text that no steward has read, changing after the
  room's review, contradicts "every room is reviewed". It is marked
  player-written and unreviewed in every reply and on gnoweb, and escaped,
  but marking is not review.
- **Strongbox.** A script can compute any combination from the public
  source; the quest's fees (0.26 GNOT on Onyx) are the gate. Addresses are
  not people: one person can hold many. It imports `chain/banker` and, to
  check `Fund`'s coins, `chain/runtime/unsafe`; a verifier found that no
  realm importing both had passed mainnet's review by itself (0 of 47,
  2026-12-14). A prize can read as paying for
  usage. Withdrawing after the last paying block (172,800 blocks after
  deployment) is tested in filetests only.
- **Hatch.** Over 20M gas to open; a judge who has never entered Undercroft
  cannot open it; and importing another team's realm gives their project a
  user it did not ask for. Do not dig or list it until Undercroft's author
  has agreed. A small read on their side (has this address come down?) would
  cost a few million gas instead of tens.
