# API: the world and the stewards

Every exported function of `gno.land/r/nym-warren001/world/v1` and `gno.land/r/nym-warren001/stewards/v1`, read from the code on this branch. The world's entry points are in `world.gno`, `build.gno`, `reads.gno` and `render.gno`. The stewards' are in `stewards.gno` and `render.gno`.

Onyx runs commit `3b45dfc`. Five world functions on this branch are not in that build: `Handover`, `Solved`, `Holds`, `NameOf` and `SolvesOf`. They are marked *(not on Onyx)*. Since `3b45dfc` the stewards realm has changed in comments only. The kit exports the same names, but two of its functions changed in the freeze pass `ed27917`: `Clean` cuts a long line of printable ASCII in one step (the same text, for some 20k gas where a 288-byte line cut to 280 cost 8M), and the kit's refusal messages no longer cut a quoted value in the middle of a character.

## Who may call

- **Main key.** A transaction signed by the account itself, calling the function directly (`cur.Previous().IsUserCall()`). The world refuses a call made by other code with `warren: call directly from a wallet`, and calls signed by a session key with `warren: a session key cannot do this; sign with your main key` (checked with `runtime.GetSessionInfo`).
- **Session key.** As above, but a session key acting for the account may also sign. The world sees the main account as the caller.
- **Code.** Called by another realm. The rule for which realm is given per function.
- **Read.** A plain function that changes nothing. It is free as a `vm/qeval` query. Called from a realm inside a transaction, it costs the gas shown.

Every wallet entry point refuses attached coins (`warren: this call takes no coins; only Tip does`), except `Tip`. Once a successor world has accepted (`AcceptSuccessor`), `Do` returns where the Warren went, and `Join`, `RegisterRoom`, `UpdateRoom`, `Dig`, `Undig`, `SetOpen`, `Flag` and `DeclareResident` refuse. `Leave`, `Tip`, `ClaimTips`, `TransferRoom`, `AcceptRoom`, governance and the reads keep working.

## How the costs were measured

Unless a row says otherwise, the gas is **gas used by one transaction** and the bytes are its **storage delta** (100 ugnot a byte on Onyx and mainnet; negative means refunded). Both come from `gnokey maketx call -simulate only` on a local gnodev v1.8.1 chain running the launched Warren with seeded rooms and players (`npm run node:dev -w @warren/web`), on 14 December 2026:

```sh
WARREN_RPC_PORT=26657 WARREN_KEYS_DIR=/tmp/warren-keys npm run node:dev -w @warren/web   # terminal 1
docs/field-notes/api-gas.sh   http://127.0.0.1:26657 /tmp/warren-keys                     # wallet calls, 12:35Z
docs/field-notes/reads-gas.sh http://127.0.0.1:26657 /tmp/warren-keys                     # code calls and reads, 12:36Z
```

The rows depend on state (how many exits a room has, who is in it), so treat them as sizes, not constants. On Onyx the same commands ran up to 6% above a local rehearsal (README, "Costs"). Gas is paid at 1 ugnot per 1,000 gas, charged on the gas **wanted**.

## World: playing

| Function | Caller | Returns | Gas used (bytes) |
|---|---|---|---|
| `Join(name string) string` | Main key, an account that has not joined. `name` matches `[a-z][a-z0-9_-]{2,15}` after trimming and lower-casing; unique; not reserved. | The welcome and the spawn room's look. | 9,016,300 (+2,478 B) |
| `Do(command string) string` | Session key. `give` and `drop` need the main key. The caller must have joined (`warren: join first`). | What the player sees: first what others did since their last command, then the command's output. | `look` 7,338,908 (0 B); `'hello` 7,582,728 (+45 B); `who` 7,338,453 (0 B). Room verbs: design-core §9.8. |
| `Flag(room, reason string)` | Session key, a joined player, once per account per room. `reason` is cleaned and cut to 140 bytes and may be empty. | nothing | 9,176,231 (+828 B) |
| `DeclareResident(sessionKey address, kind, model, operator string)` | Main key, a joined player. `kind` is 2 to 16 letters a-z. `model` and `operator` are at most 48 bytes. The declaration cannot be withdrawn; `Leave` removes the whole player. | nothing | 6,498,634 (+997 B) |
| `Leave()` | Main key, a joined player. Burns their items and removes their record; the name becomes free. | nothing | 8,632,918 (−3,243 B, refunded to the leaver) |

## World: building

| Function | Caller | Returns | Gas used (bytes) |
|---|---|---|---|
| `RegisterRoom(spec kit.Spec, describe DescribeFn, handle VerbFn)` | Code: a deployed realm under `gno.land/r/` (not MsgRun, not a sub-realm, not the world), once, from its `init`. `spec.Owner` must be the signing account. A room with code registers unlisted. Rules: [room-spec.md](room-spec.md). | nothing | The probe room's whole deploy, with `RegisterRoom` in `init`: 28,507,913 (+20,511 B). On Onyx the world's record of each launch room was 10,581 to 10,842 B, charged at enable ([field notes](field-notes.md#4-the-storage-deposit-is-charged-at-enable-to-the-creator)). |
| `UpdateRoom(spec kit.Spec)` | Code: the registered room itself. Changes the title, blurb, scene and verbs, not the owner. A new scene clears the scene state. | nothing | 10,664,528 (+49 B) for a new title and blurb, including 1,559,022 for the call into the probe. |
| `Dig(from, dir, to, back string)` | Main key. Allowed if the caller owns `from`, or if `from` is open and the caller owns `to` (one exit per builder from an open room). `to` must be listed. At most 12 exits a room. A `back` exit needs the caller to own `to`. | nothing | 12,904,162 (+517 B) for a new exit between two seeded rooms. A refused `Dig` still pays its fee: 6.3M to 9.0M (design-core §9.8). |
| `Undig(from, dir string)` | Main key. The owner of `from`, or the owner of the exit's destination if `from` is open. | nothing | 11,330,058 (−271 B) |
| `SetOpen(room string, open bool)` | Main key, the room's owner. | nothing | 8,009,842 (0 B) |
| `TransferRoom(room string, to address)` | Main key, the owner. An offer; a new offer replaces the last; offering to oneself withdraws. | nothing | 8,228,410 (+64 B) |
| `AcceptRoom(room string)` | Main key, the account the room was offered to. | nothing | 10,120,106 (+135 B) |
| `Tip(room string)` | Main key, joined or not. ugnot attached with `-send` go to the room's jar, `chain.DerivePkgSubAddr(world, "tips/<slug>")`. | nothing | 9,734,860 (0 B), tipping 1 GNOT |
| `ClaimTips(room string)` | Main key, the owner. Pays out the jar's ugnot only; other denominations stay. | nothing | 7,712,378 (0 B) |

## World: governance

`SetListed`, `SetPolicy`, `SetSpawn` and `SetSuccessor` share one gate (`govern`). Until a policy realm accepts, only the admin (the account that deployed the world), with its main key, can call them. After that, only the policy realm can, as code, and not while room code runs. On Onyx the stewards realm accepted governance at height 1,842,225, so these happen through `Propose` and `Approve` below.

| Function | Caller | Effect | Gas used (bytes) |
|---|---|---|---|
| `SetListed(room string, listed bool)` | `govern` | Lists or unlists a room. Players in an unlisted room are sent to the spawn when they next act. The spawn room cannot be unlisted. | Through the stewards at 1 of 1: `list` 15,844,610 (+308 B); `unlist` 18,822,999 (−1,786 B) |
| `SetSpawn(room string)` | `govern` | Must be a listed room. | Through the stewards: 18,464,204 (+245 B) |
| `SetPolicy(path string)` | `govern` | Offers governance to a realm under `gno.land/r/`; `""` withdraws. There is no way back to the admin. | not measured |
| `SetSuccessor(path string)` | `govern` | Offers the world's place to a world under `gno.land/r/nym-warren001/world/`. A new offer replaces the last and `""` withdraws it. Once a successor has accepted, it cannot be changed. | not measured |
| `AcceptPolicy()` | Code: the realm `SetPolicy` named. | It becomes the policy realm. | Through the stewards (`accept`): 9.1M (+281 B), design-core §14 |
| `AcceptSuccessor()` | Code: the world `SetSuccessor` named. | This world stops taking play. | not measured |
| `Handover(room string) (DescribeFn, VerbFn)` *(not on Onyx)* | Code: the successor world only. | Hands it the room's code so the room lives on there. | not measured |

## World: reads

Free as queries (`gnokey query vm/qeval --data 'gno.land/r/nym-warren001/world/v1.WorldJSON()'`). The gas column is what a realm pays to call the read inside a transaction. It was measured with a probe realm that calls the read and returns the length of its answer (`reads-gas.sh`). The figure in brackets subtracts the 1,559,022 gas of a call that does nothing (`Bare`).

| Function | Returns | Gas in a transaction |
|---|---|---|
| `WorldJSON() string` | version, path, admin, spawn, policy, successor, offered policy and successor, counts of rooms, players and items, height | 6,428,758 (4.9M) |
| `RoomJSON(ref string) string` | One room, by path or slug, or `null`. An unlisted room is reported with `listed: false`, and clients must not show its text. | `commons`: 11,643,467 (10.1M) |
| `RoomsJSON(page int) string` | A page of at most 100 rooms, in path order | page 1 of 10 rooms: 14,493,721 (12.9M) |
| `PlayerJSON(who string) string` | One player, by address or name, or `null`. Includes `progress` (visits, solves and flags per room). | 6,153,679 (4.6M) |
| `FlagsJSON(ref string) string` | A room's last 32 reports | 7,469,484 (5.9M) |
| `JournalJSON() string` | The journal of world changes | 33,178,225 (31.6M) |
| `SceneSVG(ref string) string` | The room drawn as SVG, or `""` | `commons`: 12,301,224 (10.7M) |
| `MapSVG() string` | The map within 5 cells of the spawn, at most 121 rooms | 24,785,846 (23.2M) |
| `RoomOwner(ref string) address` | The owner, or `""` | by slug: 7,252,963 (5.7M) |
| `Solved(addr address, room string) bool` *(not on Onyx)* | Has the account solved the room (by path or slug)? | by path 4.66M to 4.74M; by slug 6.46M to 6.57M. These four rows are whole transactions, of which 0.99M is a transaction that asks nothing ([world-reads.md](world-reads.md), 14 Dec 2026). |
| `Holds(addr address, issuer, kind string) bool` *(not on Onyx)* | Does the account hold an item of `kind` minted by realm `issuer`? `""` kind matches any; `""` issuer matches nothing. | 4.56M to 6.54M (up to ~2M more for a full inventory) |
| `NameOf(addr address) string` *(not on Onyx)* | The player's name, or `""` | 4.49M to 4.50M |
| `SolvesOf(addr address) int` *(not on Onyx)* | Rooms solved, or 0 | 4.63M to 4.64M |
| `Render(path string) string` | gnoweb pages: `""`, `ghost/<slug>`, `room/<slug>`, `@<name>`, `journey/<name>`, `rooms`, `players`, `changelog` | query only (`vm/qrender`) |

Adding the four typed reads made every `Join` and `Do` cost 19,580 gas more, and the build and governance calls 19,580 to 36,467 more, measured on two chains played the same way: each exported function is one more slot in the package block, which every transaction into the world reads ([world-reads.md](world-reads.md)).

## Stewards

Every entry point has the same gate, checked in this order: a direct wallet call; no coins attached; not a session key; the caller is a steward. The rules are in [stewards-charter.md](stewards-charter.md).

| Function | Caller | Returns | Gas used (bytes) |
|---|---|---|---|
| `Propose(kind, target, reason string) int` | Main key, a steward. Counts as the proposer's approval; at threshold 1 the act runs before `Propose` returns. | The proposal's id | At 1 of 1: `list` 15,844,610 (+308 B); `unlist` 18,822,999 (−1,786 B); `spawn` 18,464,204 (+245 B); `addmember` 4,203,304 (+262 B). At 2 of 2, opening a proposal: 12,788,396 (+2,079 B). |
| `Approve(id int)` | Main key, a steward, on an open proposal that has not expired. | nothing | The approval that executes an `unlist`: 14,554,384 (−1,743 B) |
| `Cancel(id int)` | Main key, the steward who proposed it. | nothing | 2,972,800 (+2 B) |
| `Render(path string) string` | Read | The council page: office, stewards, open proposals, recent acts, how listing works | query only |

The stewards' `Render` page suggests `-gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot` for an act. That covers every row above.
