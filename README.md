# Warren

[![ci](https://github.com/OoJae/warren/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/OoJae/warren/actions/workflows/ci.yml)

**A shared world in pixel art and text, built so that strangers can add rooms to it safely.** A room is a realm. The world keeps the room's crossing function, calls it inside the player's transaction, and applies nothing from the reply until it has checked it against its own records. Built on Gno.land.

![The web client: seven players in the Commons; one makes a wish and the room's own code tells everyone](docs/img/play.png)

<sub>The web client on a local chain with seeded test players. The scene is drawn from on-chain data, the terminal shows what the world answered, and a line marked `»` is something the room's own code told everyone in it.</sub>

| | |
|---|---|
| **Play on gnoweb (Onyx testnet)** | https://onyx.testnets.gno.land/r/nym-warren001/world/v1 |
| **Web client** | https://warren-bbn.pages.dev (points at the Onyx testnet) |
| **Mainnet** | **Coming, not live yet.** `gno.land/r/nym-warren001/world/v1` on https://gno.land is planned before 18 December 2026. |
| **The stewards (who list rooms)** | https://onyx.testnets.gno.land/r/nym-warren001/stewards/v1 |

## In four lines

- The world realm, `gno.land/r/nym-warren001/world/v1`, stores each room's handler (a crossing closure the room registered from its own `init`) and calls it whenever a player's command reaches that room: `r.handle(cross(cur), ctx)`. One transaction runs the world's code and a stranger's.
- The VM confines that stranger to their own realm, and the world checks every reply against its own records before applying any of it.
- Ghosts walk in with no wallet. Players join with one transaction, then play through a session key, with no pop-ups.
- Builders deploy a room. A room with code runs for nobody until the stewards, a council realm with a threshold (one steward today), have read that code and listed it. The builder then digs a portal into the room from the Portal Hall.

The launch world has six rooms: the Threshold (built into the world), the Commons (where newcomers arrive and the Warden answers questions), the Lamplit Library, the Tinker's Workshop, the Observatory and the Portal Hall. A quest, **The Star Chart**, runs through three of them.

### On chain since 2 December 2026

| When (UTC) | What | Record |
|---|---|---|
| 2 Dec 2026, 18:57 | The namespace `nym-warren001` is registered on Onyx | block 1,578,634, [`FE0y8utS+VQb5lxd5MZFiQ7PVh96nl/R8aLYWx/Hnkc=`](https://rpc.onyx.testnets.gno.land/tx?hash=FE0y8utS%2BVQb5lxd5MZFiQ7PVh96nl%2FR8aLYWx%2FHnkc%3D) |
| 2 Dec 2026, 19:02 | The first command through a stored crossing function: a test world calls a room realm's handler (`pull`), [spike (a)](docs/spikes.md) | block 1,578,704, [`Bu5VwlnKYMI0g+LCYqqKpsf9iC1dYcCIwgHkRoDadG0=`](https://rpc.onyx.testnets.gno.land/tx?hash=Bu5VwlnKYMI0g%2BLCYqqKpsf9iC1dYcCIwgHkRoDadG0%3D) |
| 13 and 14 Dec 2026 | The Warren's 13 packages are submitted, enabled and launched on Onyx | [Launch transactions](#launch-transactions) |
| 14 Dec 2026 | A whole quest is played through a session key, 19 transactions | [A tour with receipts](#a-tour-with-receipts) |
| Mainnet | Not submitted yet | |

## Why this needs Gno

- **Stored crossing callbacks (interrealm v2).** `RegisterRoom(cur, spec, describe, handle)` keeps the room's `func(cur realm, ctx kit.Ctx) kit.Reply`. When a command reaches the room, `callRoom` in `world.gno` calls it as `r.handle(cross(cur), ...)` while it holds a re-entrancy lock. The closure runs as the room's realm, so it can write the room's own state and nothing else. When a hostile room kept the `ctx` slices and wrote to them in a later transaction, the VM refused, because those objects belong to the world's realm (`attack_hoard`). There is no sandbox of our own: the realm boundary does that job.
- **Identity comes from the call stack, never from arguments.** Every player entry point requires `cur.Previous().IsUserCall()`. `RegisterRoom` registers only the calling realm's own path, and only for code under `gno.land/r/`. A room's handler starts with `kit.Check(ctx, cur)`, which refuses any caller outside `gno.land/r/nym-warren001/world/` and any `ctx` meant for another room. No function takes an address to learn who is calling.
- **Provenance is a package path.** The world stamps each item with the path of the realm that minted it. So one author's room can open a gate only for an item that another author's realm made: `templates.ItemGate{Issuer: "gno.land/r/nym-warren001/rooms/tinker/v1", Kind: "lens"}`. The Star Chart is three realms that work together this way. A look-alike item minted anywhere else is refused, and the refusal says why.
- **The code that runs is the code you can read.** Typing `@source` in any room prints its gnoweb `$source` link. A room with code registers unlisted and runs for nobody until a steward has read its deployed source and listed it. Review means reading what is on chain.
- **Session accounts.** One wallet approval sends `Join` and `/auth.m_create_session` together. The session key may only call `vm/exec:gno.land/r/nym-warren001/world/v1`, has a daily spending limit and an expiry, and the world still sees the player's own address as the caller. Through `runtime.GetSessionInfo()` the world refuses the main-key-only actions (`give`, `drop`, `Join`, `Dig`, …) from a session key.
- **gnoweb is a full client.** `Render` serves the home page, a ghost page for every room, maps and journeys as Markdown with SVG data URIs. Render never calls room code: it draws only what the world has stored.

## The authority model

A room's code runs in a player's transaction under the room's own authority. Every row below is pinned by a test that plays a hostile realm from `gno/r/nym-warren001/attacks/` against the world and asserts the exact refusal. Filetests are in `gno/r/nym-warren001/attacks/suite/v1/filetests/`.

| A hostile room or caller tries to… | What stops it | Proven by |
|---|---|---|
| move you through an exit the room does not have | `kit.Validate` checks `Reply.Move` against the world's own list of the room's exits, not against the `ctx` the room was handed | `attack_teleport_filetest.gno` |
| burn items you did not name, or forge an `ItemRef` | `Takes` must be serials the world matched from your command itself | `attack_steal_filetest.gno` |
| mint items in another room's name, or pass as a real room | the world sets each item's issuer to the minting realm's path; a copied title gets its own slug (`study-2`) | `attack_impostor_filetest.gno` |
| call back into the world while its own code runs | a re-entrancy lock, plus the `IsUserCall()` gate on every player entry point | `attack_reenter_filetest.gno` |
| act for a player from a realm (a puppet) | player actions must come straight from a wallet; a realm can register only itself | `attack_puppet_filetest.gno` |
| use another room's handler (confused deputy) | `kit.Check`: the caller must be a Warren world, `ctx.World` must be that caller, and `ctx.Room` must be this realm | `attack_deputy_filetest.gno` |
| keep the `ctx` slices and write to them later | the VM refuses writes to the world's objects; the world keeps its own copies of every reply | `attack_hoard_filetest.gno` |
| flood the world (lines, grants, flags, scene changes, a 100 kB line) | `kit` limits: too many lines, grants, flags or scene changes abort the whole command; an over-long line is cut | `attack_spam_filetest.gno` |
| set scene state its picture cannot show | `scene.ValidState` on every change | `attack_scene_filetest.gno` |
| register twice, as a sub-realm, from a wallet or from an `/e/` run | `RegisterRoom` wants a code caller under `gno.land/r/`; one realm, one room | `attack_register_filetest.gno` |
| register a room in someone else's name | the owner must be the account that signs the registration; a transfer is an offer the new owner must accept | `attack_framed_filetest.gno` |
| put words in a player's mouth, or fake the world's own output | the world turns line breaks and separators into spaces and drops control and bidi characters; echoes are marked `»` and logged as the room's words | `attack_echo_filetest.gno`, `attack_inject_filetest.gno` |
| govern: list itself, move the spawn, change the policy | before a policy exists, only the admin from a wallet; after that, only the policy realm, and never while room code runs. The stewards accept direct wallet calls only | `attack_admin_filetest.gno`; `TestPolicyRealm` in `attacks/suite/v1/suite_test.gno`; `stewards/v1/filetests/z_page_filetest.gno` |
| drain a room's tip jar | jars are sub-addresses of the world; only the owner's `ClaimTips` pays out, and in `ugnot` only | `attack_claim_filetest.gno`, `attack_dust_filetest.gno` |
| take every exit of an open room | one exit per builder, counted by who dug it | `attack_spawnexits_filetest.gno` |
| trap players with code that panics | `home` never runs room code | `attack_trap_filetest.gno` |
| use a session key to give away what you hold | `give`, `drop`, `Join`, `Dig` and the other main-key actions refuse a session key. `gno test` cannot sign with a session key, so this is checked on gnodev | `Join` refused for a session key: `packages/session-signer/test/integration/session.int.ts`; `drop` sent to the main key: `web/e2e/session.spec.ts` |
| make visitors pay its storage deposit, then collect the refund | **The world cannot stop this:** interrealm v2 has no read-only call. Rooms with code stay unlisted until the stewards have read them, and the web client caps every command with `max_deposit` (gnoweb's own forms send no cap) | `attack_leech_filetest.gno` measures the cost; `attacks/siphon` waits unlisted in `TestPolicyRealm` |

Also pinned: look-alike and unnameable items (`attack_lookalike`, `attack_unnameable`), flag stuffing and first-solver gaming across `Leave` (`attack_reflag`, `attack_resolve`), upper-case owner addresses (`attack_upperowner`), `Leave` and item identity (`attack_leave`), digging into someone else's room (`attack_backdig`), and player-index grinding, now bounded by B+ trees under each hash shelf (`attack_grind`, `attack_spread`).

## Verify it in one minute

**In a browser (gnoweb, Onyx):**

- The world: https://onyx.testnets.gno.land/r/nym-warren001/world/v1
- The Commons as a ghost: https://onyx.testnets.gno.land/r/nym-warren001/world/v1:ghost/commons
- A room's record (owner, verbs, tip jar, a link to its code): https://onyx.testnets.gno.land/r/nym-warren001/world/v1:room/library
- That room's source: https://onyx.testnets.gno.land/r/nym-warren001/rooms/library/v1$source
- Where the world calls room code (`callRoom`): https://onyx.testnets.gno.land/r/nym-warren001/world/v1$source&file=world.gno
- Every change to the world's shape and government: https://onyx.testnets.gno.land/r/nym-warren001/world/v1:changelog

**From a terminal** (gnokey v1.8.1 and jq; reads are free):

```sh
RPC=https://rpc.onyx.testnets.gno.land:443
W=gno.land/r/nym-warren001/world/v1
q() { gnokey query vm/qeval_json -remote "$RPC" -data "$1" | sed -n 's/^data: //p' | jq -r '.results[0].V.value'; }

q "$W.WorldJSON()" | jq '{spawn, policy, rooms, players, items}'  # the stewards govern; the Commons is the spawn
q "$W.RoomJSON(\"threshold\")" | jq '{open, listed}'             # open: false, so builders dig from the Portal Hall
q "$W.RoomJSON(\"portalhall\")" | jq '{open, exits}'
q "$W.RoomJSON(\"library\")" | jq '{path, owner, listed, handler, describe, verbs}'
q "$W.JournalJSON()" | jq '.[-6:]'                                # the latest changes: the last digs, Spawn, PolicyOffer, Policy
gnokey query vm/qfile -remote "$RPC" -data gno.land/r/nym-warren001/rooms/library/v1         # the room's files
gnokey query vm/qpkgmeta_json -remote "$RPC" -data gno.land/r/nym-warren001/world/v1        # status and the submitting key
```

**In a room:** `@source` prints the room's code link, `@exits` shows where each exit leads, and `@whoami` says whether that command was signed with a session key or your main key.

### Launch transactions

The launch on Onyx was 28 transactions from the launch key. The 13 packages were submitted on 13 December 2026 (blocks 1,836,941 to 1,837,279), and the network's review enabled them over the next five hours. The 15 calls followed on 14 December (blocks 1,842,180 to 1,842,225). Each hash links to the node's own record of that transaction. The mainnet launch sends the same 28 and is not done yet.

Onyx runs the code of commit `3b45dfc`. A package on Gno.land cannot be replaced at its path, so the freeze pass made after that submit (`ed27917`: rooms handed over to a successor world, player progress in `PlayerJSON`, and that commit's other fixes) is in this repository and goes to mainnet. The nightly smoke job lists the difference file by file.

<details>
<summary>The 28 launch transactions on Onyx</summary>

| # | Transaction | Block | Tx hash |
|---|---|---|---|
| 1 | addpkg `p/nym-warren001/kit/v1` | 1836941 | [`05ACF4h1M1q5RaV3Xb6zIGBlXbz4aOZVJew2lHV95bk=`](https://rpc.onyx.testnets.gno.land/tx?hash=05ACF4h1M1q5RaV3Xb6zIGBlXbz4aOZVJew2lHV95bk%3D) |
| 2 | addpkg `p/nym-warren001/grammar/v1` | 1837230 | [`U2IvCwdcszg+Du70rbzZa6prZKUZawnqS+DEdAliO2g=`](https://rpc.onyx.testnets.gno.land/tx?hash=U2IvCwdcszg%2BDu70rbzZa6prZKUZawnqS%2BDEdAliO2g%3D) |
| 3 | addpkg `p/nym-warren001/scene/v1` | 1837235 | [`hrZbm7SdC+RA4mZ+L860u4yLjo77KUC1KozO8dU3TdE=`](https://rpc.onyx.testnets.gno.land/tx?hash=hrZbm7SdC%2BRA4mZ%2BL860u4yLjo77KUC1KozO8dU3TdE%3D) |
| 4 | addpkg `p/nym-warren001/templates/v1` | 1837239 | [`R6D2I6VQQCQcBdEspkSqPV2w5pv+8RQjcPTJ44FU4J0=`](https://rpc.onyx.testnets.gno.land/tx?hash=R6D2I6VQQCQcBdEspkSqPV2w5pv%2B8RQjcPTJ44FU4J0%3D) |
| 5 | addpkg `p/nym-warren001/mapsvg/v1` | 1837244 | [`2Zj9oMpCxCUnaaIVwWMdjNze4TlEwDeIcsti+GsdmEg=`](https://rpc.onyx.testnets.gno.land/tx?hash=2Zj9oMpCxCUnaaIVwWMdjNze4TlEwDeIcsti%2BGsdmEg%3D) |
| 6 | addpkg `p/nym-warren001/kittest/v1` | 1837249 | [`LvBUHxn5N7SRPcTzrvhNTn7EwWvJRblevcyUVWu0f2w=`](https://rpc.onyx.testnets.gno.land/tx?hash=LvBUHxn5N7SRPcTzrvhNTn7EwWvJRblevcyUVWu0f2w%3D) |
| 7 | addpkg `r/nym-warren001/world/v1` | 1837256 | [`bpgnEya9FYk+UMUQRQrje/3Se2/ZyOQJW0zFcRnAkU4=`](https://rpc.onyx.testnets.gno.land/tx?hash=bpgnEya9FYk%2BUMUQRQrje%2F3Se2%2FZyOQJW0zFcRnAkU4%3D) |
| 8 | addpkg `r/nym-warren001/stewards/v1` | 1837260 | [`Xh3ZyJOjtxfurGeOaSQ5Bx0nZw46R0T0Ly9bFpSXK2c=`](https://rpc.onyx.testnets.gno.land/tx?hash=Xh3ZyJOjtxfurGeOaSQ5Bx0nZw46R0T0Ly9bFpSXK2c%3D) |
| 9 | addpkg `r/nym-warren001/rooms/commons/v1` | 1837263 | [`tfznja1GYb2v+wMkSvViWM7mJ7+4Z/XnIUMNdmiVPXQ=`](https://rpc.onyx.testnets.gno.land/tx?hash=tfznja1GYb2v%2BwMkSvViWM7mJ7%2B4Z%2FXnIUMNdmiVPXQ%3D) |
| 10 | addpkg `r/nym-warren001/rooms/library/v1` | 1837267 | [`1ASgYnPnWLnLCyoR5PcNcoc0z8F2OiIgABLQRgNt6mY=`](https://rpc.onyx.testnets.gno.land/tx?hash=1ASgYnPnWLnLCyoR5PcNcoc0z8F2OiIgABLQRgNt6mY%3D) |
| 11 | addpkg `r/nym-warren001/rooms/tinker/v1` | 1837271 | [`ouUysjJCj6ktRZQallVXtWW7uWgrEfJp2sbUrUuDYts=`](https://rpc.onyx.testnets.gno.land/tx?hash=ouUysjJCj6ktRZQallVXtWW7uWgrEfJp2sbUrUuDYts%3D) |
| 12 | addpkg `r/nym-warren001/rooms/observatory/v1` | 1837276 | [`Zxl1pkUttLup6un2jRhU1D+FLzoo5regjfjAjY9uJAI=`](https://rpc.onyx.testnets.gno.land/tx?hash=Zxl1pkUttLup6un2jRhU1D%2BFLzoo5regjfjAjY9uJAI%3D) |
| 13 | addpkg `r/nym-warren001/rooms/portalhall/v1` | 1837279 | [`jxR9mge/qS3thBgZvQiKNcT60LZakFliHnDC+MdTPlo=`](https://rpc.onyx.testnets.gno.land/tx?hash=jxR9mge%2FqS3thBgZvQiKNcT60LZakFliHnDC%2BMdTPlo%3D) |
| 14 | `SetOpen(threshold, false)` | 1842180 | [`bWPNiLBq+Q+3uEeVPwiQTaYPe6gaz1VKXsdMu6hd83g=`](https://rpc.onyx.testnets.gno.land/tx?hash=bWPNiLBq%2BQ%2B3uEeVPwiQTaYPe6gaz1VKXsdMu6hd83g%3D) |
| 15 | `SetListed(commons, true)` | 1842195 | [`tLqvKBaT6iDeeHSie0pyHIuox591VH+YBbrAk7rv9hk=`](https://rpc.onyx.testnets.gno.land/tx?hash=tLqvKBaT6iDeeHSie0pyHIuox591VH%2BYBbrAk7rv9hk%3D) |
| 16 | `SetListed(library, true)` | 1842197 | [`TSLFJ7gHoMWvl7vla1SBr7Q2z8Qg3qj6Oai+pzX5E44=`](https://rpc.onyx.testnets.gno.land/tx?hash=TSLFJ7gHoMWvl7vla1SBr7Q2z8Qg3qj6Oai%2BpzX5E44%3D) |
| 17 | `SetListed(tinker, true)` | 1842199 | [`Bh8u3yTqYNBA5ylcGirA4raa3rTKxKLHi8CT/wXGvZk=`](https://rpc.onyx.testnets.gno.land/tx?hash=Bh8u3yTqYNBA5ylcGirA4raa3rTKxKLHi8CT%2FwXGvZk%3D) |
| 18 | `SetListed(observatory, true)` | 1842201 | [`WC/F8d3HUAjVhjibMzOtWBwzpPWVDre1REh9DvUEKDM=`](https://rpc.onyx.testnets.gno.land/tx?hash=WC%2FF8d3HUAjVhjibMzOtWBwzpPWVDre1REh9DvUEKDM%3D) |
| 19 | `SetListed(portalhall, true)` | 1842203 | [`ewtGexaF/3gT1+exQIh/Udos8AhnLfbDkQj3Ujpfrfw=`](https://rpc.onyx.testnets.gno.land/tx?hash=ewtGexaF%2F3gT1%2BexQIh%2FUdos8AhnLfbDkQj3Ujpfrfw%3D) |
| 20 | `Dig(threshold, north, commons, south)` | 1842206 | [`z55Ictj+yD7ZPesLPtARLp7UuVKk9t1q72c2yFNAKBU=`](https://rpc.onyx.testnets.gno.land/tx?hash=z55Ictj%2ByD7ZPesLPtARLp7UuVKk9t1q72c2yFNAKBU%3D) |
| 21 | `Dig(threshold, east, library, west)` | 1842208 | [`Ev/Ct9AZjDBRhui2MvMYVsvfLW7KaOq93nVffjnWgp0=`](https://rpc.onyx.testnets.gno.land/tx?hash=Ev%2FCt9AZjDBRhui2MvMYVsvfLW7KaOq93nVffjnWgp0%3D) |
| 22 | `Dig(threshold, west, tinker, east)` | 1842211 | [`znBY02xbQhxOWmbm3v/b53J2Hsb+o1bHAlnx4qVd75o=`](https://rpc.onyx.testnets.gno.land/tx?hash=znBY02xbQhxOWmbm3v%2Fb53J2Hsb%2Bo1bHAlnx4qVd75o%3D) |
| 23 | `Dig(threshold, south, portalhall, north)` | 1842214 | [`ppFPxedJY1pBz+ueZO4SemkjHe6F7WkHMlEWLl6scq4=`](https://rpc.onyx.testnets.gno.land/tx?hash=ppFPxedJY1pBz%2BueZO4SemkjHe6F7WkHMlEWLl6scq4%3D) |
| 24 | `Dig(library, up, observatory, down)` | 1842217 | [`FJsZ4Z5yMyJ1pKkybiuR3t1rjk38m9fIXtSaYfzlFe4=`](https://rpc.onyx.testnets.gno.land/tx?hash=FJsZ4Z5yMyJ1pKkybiuR3t1rjk38m9fIXtSaYfzlFe4%3D) |
| 25 | `SetOpen(portalhall, true)` | 1842219 | [`Ak5emfY86KN/vU/crojgAoNmgH2bOlu3uqzOXK/ZtO8=`](https://rpc.onyx.testnets.gno.land/tx?hash=Ak5emfY86KN%2FvU%2FcrojgAoNmgH2bOlu3uqzOXK%2FZtO8%3D) |
| 26 | `SetSpawn(commons)` | 1842221 | [`qeHpR3reBIgMmTHW0vxTKD6kMNnBmCDA+hDkbbo6EhY=`](https://rpc.onyx.testnets.gno.land/tx?hash=qeHpR3reBIgMmTHW0vxTKD6kMNnBmCDA%2BhDkbbo6EhY%3D) |
| 27 | `SetPolicy(gno.land/r/nym-warren001/stewards/v1)` | 1842223 | [`MBXxJZikA4/uE5Pfp1lAW69/Ij6QYfjcsC2fpAGwcXQ=`](https://rpc.onyx.testnets.gno.land/tx?hash=MBXxJZikA4%2FuE5Pfp1lAW69%2FIj6QYfjcsC2fpAGwcXQ%3D) |
| 28 | `stewards.Propose("accept", "", …)`: the council takes up governance | 1842225 | [`K9Wv/gffGmllyfC7G9Pi9/6+Ns6bFYWiBUEbWmJAz/k=`](https://rpc.onyx.testnets.gno.land/tx?hash=K9Wv%2FgffGmllyfC7G9Pi9%2F6%2BNs6bFYWiBUEbWmJAz%2Fk%3D) |

</details>

### A tour with receipts

[`tools/tour.mts`](tools/tour.mts) plays the Star Chart on a live network and writes down every hash. A main key signs one transaction that holds `Join` and the session grant. The session key then signs every command, and the main key revokes the session at the end.

On Onyx, on 14 December 2026, the tour was 19 transactions in 19 consecutive blocks (1,842,391 to 1,842,409), 65 seconds from the first to the last. Fees came to 0.26 GNOT and storage deposits to 1.15 GNOT. Three things it shows on a public network:

- **One approval, then no wallet.** Transaction 1 is `Join` plus `/auth.m_create_session`. Transactions 2 to 18 are signed by the session key, and the world still saw the player's own address as the caller.
- **Three realms trusting each other's items.** The library's feather (9) let the tinker's room make a lens (12), and the lens let the Observatory chart a star (17). The chart names its maker: `star chart — chart #3, made by The Observatory (gno.land/r/nym-warren001/rooms/observatory/v1). Bearing 4066, charted by tourguide at block 1842407.`
- **The session key cannot give away what the player holds.** Its `drop chart` was refused in simulation: "a session key cannot do this; sign with your main key".

The player is `tourguide`, the team's own account, which still stands in the Observatory.

<details>
<summary>The tour's 19 transactions on Onyx</summary>

| # | Signed by | Command | Block | Gas used | Fee (GNOT) | Stored (GNOT) | Tx |
|---|---|---|---|---|---|---|---|
| 1 | main key | `Join("tourguide") + /auth.m_create_session, one transaction` | 1842391 | 9093896 | 0.0114 | 0.2532 | [`GRTPI0WXhdhZXKDyPE8OSIsSSgerxBb66z4cAHZTICI=`](https://rpc.onyx.testnets.gno.land/tx?hash=GRTPI0WXhdhZXKDyPE8OSIsSSgerxBb66z4cAHZTICI%3D) |
| 2 | session key | `look` | 1842392 | 6999154 | 0.0089 | 0.0018 | [`RVEa6Dgq42vRNmDFsvjR4A19ldHolr0oEUml/f16Gs4=`](https://rpc.onyx.testnets.gno.land/tx?hash=RVEa6Dgq42vRNmDFsvjR4A19ldHolr0oEUml%2Ff16Gs4%3D) |
| 3 | session key | `talk to warden` | 1842393 | 12852395 | 0.0159 | 0.0769 | [`VyqQZ9Mk3KtrHU7CLwm+g1iw90iyyb3s8oayOHXVsF0=`](https://rpc.onyx.testnets.gno.land/tx?hash=VyqQZ9Mk3KtrHU7CLwm%2Bg1iw90iyyb3s8oayOHXVsF0%3D) |
| 4 | session key | `2` | 1842394 | 12570866 | 0.0156 | 0.0044 | [`NFkR8mZ/+8ARZpSnlpuinCchQ20pxCZMqANxHUkNi3M=`](https://rpc.onyx.testnets.gno.land/tx?hash=NFkR8mZ%2F%2B8ARZpSnlpuinCchQ20pxCZMqANxHUkNi3M%3D) |
| 5 | session key | `'Off to find my star.` | 1842395 | 8011480 | 0.0101 | 0.0072 | [`zunKd8QOqe01VzU4UBPUraQ9+wP2d1qGg/UtRcvmtWw=`](https://rpc.onyx.testnets.gno.land/tx?hash=zunKd8QOqe01VzU4UBPUraQ9%2BwP2d1qGg%2FUtRcvmtWw%3D) |
| 6 | session key | `s` | 1842396 | 8631998 | 0.0109 | 0.0579 | [`qVC9NMB42G55QjJckyg7Bbr2D+t+rLOGWrfcW47YZpg=`](https://rpc.onyx.testnets.gno.land/tx?hash=qVC9NMB42G55QjJckyg7Bbr2D%2Bt%2BrLOGWrfcW47YZpg%3D) |
| 7 | session key | `e` | 1842397 | 13203693 | 0.0163 | 0.0203 | [`NMEy3BGPfWRopwq8HLR8q/ZcFrx43rs1eH+3cH6b0pc=`](https://rpc.onyx.testnets.gno.land/tx?hash=NMEy3BGPfWRopwq8HLR8q%2FZcFrx43rs1eH%2B3cH6b0pc%3D) |
| 8 | session key | `read riddle` | 1842398 | 10614433 | 0.0132 | 0.0000 | [`G+91TZeFnOWH/+XGKixz7sdPiVffI/xs0ItczxQvrRg=`](https://rpc.onyx.testnets.gno.land/tx?hash=G%2B91TZeFnOWH%2F%2BXGKixz7sdPiVffI%2Fxs0ItczxQvrRg%3D) |
| 9 | session key | `answer star` | 1842399 | 14623598 | 0.0180 | 0.2262 | [`wPad1uduLGUF2Zc2A+i4Mk/ijakeUAHNiVu4u5VY2Zo=`](https://rpc.onyx.testnets.gno.land/tx?hash=wPad1uduLGUF2Zc2A%2Bi4Mk%2FijakeUAHNiVu4u5VY2Zo%3D) |
| 10 | session key | `w` | 1842400 | 12411751 | 0.0154 | 0.0071 | [`8Lc0+nqLrKqIi7CF2SYsHGOwIl4UcXtloP6xrqh21r0=`](https://rpc.onyx.testnets.gno.land/tx?hash=8Lc0%2BnqLrKqIi7CF2SYsHGOwIl4UcXtloP6xrqh21r0%3D) |
| 11 | session key | `w` | 1842401 | 9864833 | 0.0123 | 0.0195 | [`WRUrqM98dBSJvIsrb6xhHYyOReWfNotw+PhszS9EOmE=`](https://rpc.onyx.testnets.gno.land/tx?hash=WRUrqM98dBSJvIsrb6xhHYyOReWfNotw%2BPhszS9EOmE%3D) |
| 12 | session key | `assemble lens` | 1842402 | 16983177 | 0.0209 | 0.1974 | [`/1yNvs2h5Nb/NFsCgc57bXOUT9FzNUOomyknFymM+g0=`](https://rpc.onyx.testnets.gno.land/tx?hash=%2F1yNvs2h5Nb%2FNFsCgc57bXOUT9FzNUOomyknFymM%2Bg0%3D) |
| 13 | session key | `e` | 1842403 | 8735273 | 0.0110 | 0.0071 | [`hzSz4mG3jtehpiTxs94m5d3drrOwjwfkCnQJgNKtOyQ=`](https://rpc.onyx.testnets.gno.land/tx?hash=hzSz4mG3jtehpiTxs94m5d3drrOwjwfkCnQJgNKtOyQ%3D) |
| 14 | session key | `e` | 1842404 | 13583809 | 0.0168 | 0.0069 | [`NvM3ypXkGj4YMSCN2NHk7avi/b7v4Iz4Sjb1dXC6IxA=`](https://rpc.onyx.testnets.gno.land/tx?hash=NvM3ypXkGj4YMSCN2NHk7avi%2Fb7v4Iz4Sjb1dXC6IxA%3D) |
| 15 | session key | `read atlas` | 1842405 | 10466971 | 0.0131 | 0.0000 | [`TyWqG3DpyV1uwWRTiA3r0nXzZAwDt2aZZFfhKtmiDdE=`](https://rpc.onyx.testnets.gno.land/tx?hash=TyWqG3DpyV1uwWRTiA3r0nXzZAwDt2aZZFfhKtmiDdE%3D) |
| 16 | session key | `u` | 1842406 | 13856934 | 0.0171 | 0.0205 | [`LrqbyivhhpHZWm4hphk2eNeZinKVGS52g+OPoHinUCc=`](https://rpc.onyx.testnets.gno.land/tx?hash=LrqbyivhhpHZWm4hphk2eNeZinKVGS52g%2BOPoHinUCc%3D) |
| 17 | session key | `dial 4066 on telescope` | 1842407 | 18099201 | 0.0222 | 0.2418 | [`o1ntBE3t42PB/nHaDRKBOwqiKneJqJmfm44ZUj/Qh1w=`](https://rpc.onyx.testnets.gno.land/tx?hash=o1ntBE3t42PB%2FnHaDRKBOwqiKneJqJmfm44ZUj%2FQh1w%3D) |
| 18 | session key | `examine chart` | 1842408 | 9800986 | 0.0123 | 0.0000 | [`Qb/eoypyKvnBMskiUFbwb7lmYtN+h7t5QfCMWTl2Jb4=`](https://rpc.onyx.testnets.gno.land/tx?hash=Qb%2FeoypyKvnBMskiUFbwb7lmYtN%2Bh7t5QfCMWTl2Jb4%3D) |
| 19 | main key | `/auth.m_revoke_session` | 1842409 | 935164 | 0.0020 | 0.0000 | [`42uKRRa0VY2iPse/Sa969HsQB6ijxn/IQzSsSa1xNhI=`](https://rpc.onyx.testnets.gno.land/tx?hash=42uKRRa0VY2iPse%2FSa969HsQB6ijxn%2FIQzSsSa1xNhI%3D) |

</details>

## Play

<p>
<img src="docs/img/home-gnoweb.png" alt="The world's home page on gnoweb: the Commons drawn live, the Star Chart, Walk in as a ghost" width="49%">
<img src="docs/img/mobile.png" alt="The web client on a phone: the Commons, a conversation and the room's narration" width="25%">
</p>

**Web client** ([warren-bbn.pages.dev](https://warren-bbn.pages.dev)). You start as a ghost in the Commons: walk with `n`/`s`/`e`/`w` or click a doorway. Ghost reads are free queries. **Play** offers two ways in:

- **Connect Adena.** One approval signs one transaction holding `Join(name)` and a session grant. The Join dialog shows the cost before you sign: about 2.5 KB stored, a 0.25 GNOT deposit that you get back if you leave, plus gas. Playing on stores more: the whole Star Chart locked 1.15 GNOT and paid 0.26 GNOT in fees on Onyx ([Costs](#costs-measured)). The session key is made in your browser. It can only call the world, spend at most 5 GNOT a day (the default), and it stops after 7 days. You can revoke it from the session panel.
- **Play on testnet without a wallet.** A throwaway key in your browser, funded from the Onyx faucet (behind a captcha). Testnet only.

<img src="docs/img/join.png" alt="The Join dialog: the cost before signing, then one approval for a play session" width="70%">

The client simulates every command first, so a refusal costs nothing, and signs with `max_deposit` set to 0.5 GNOT. `give` and `drop` go to your wallet for an approval, because a session key could otherwise give away what you hold.

**On gnoweb**, the home page has **Walk in as a ghost** and **Join and play**. gnoweb's transaction forms send no deposit cap, so in rooms with code use the web client or gnokey with `-max-deposit`. The ghost page of every room with code carries that warning.

**With gnokey:**

```sh
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Join -args "mira" \
  -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 500000ugnot \
  -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 <your-key>
# then the same with: -func Do -args "talk to warden"
```

The whole fee is charged whatever the command uses: 50000ugnot pays for 50M gas at Onyx's minimum price, which is more than any launch command needs.

**Commands** (the world's own; `help` lists them and the current room's verbs):

| | |
|---|---|
| Move | `n` `s` `e` `w` `ne` `nw` `se` `sw` `u` `d` `in` `out`, `go <exit>` (`go garden`), `home` |
| Look | `look` (`l`), `examine <thing>` (`x`), `inventory` (`i`), `who` |
| Talk | `'hello` or `say hello`; `:waves` or `emote waves` |
| Things | `take <thing>`, `drop <thing>`, `give <thing> to <player>` (`drop` and `give` need your main key) |
| World | `@exits`, `@source`, `@whoami`, `help` |

Verbs the world does not know go to the room's code: `talk to warden`, `choose 2` (or just `2`), `read noticeboard`, `drink` and `wish` in the Commons; `read signpost` in the Portal Hall. A typo gets a suggestion: `"raed" is not a command here. Did you mean read?`

**The Star Chart.** You arrive in the Commons. `talk to warden` and choose 2 to ask about the Star Chart. Then go `s` to the Threshold, `e` into the Lamplit Library, and `read riddle`. The rest is yours to find: three rooms, each its own realm, that trust each other's items by the realm that minted them. If you say you are stuck, the Warden's hints get plainer. The prize is a star chart signed with your name.

## Build a room

**The quick way is the Workshop** on the web client's Build page (`/build`). It takes a room from a template to a live realm in seven steps:

1. Pick a template: Door, Container, Dialogue, Riddle, Item gate, Per-player lock or Scenery.
2. Name the room.
3. Edit its code in the page.
4. Sketch its scene, drawn by the same renderer the world uses.
5. Check it. The check reads the code as the chain, the world, the kit and the templates would, and names the line that is wrong. It reads source only, so it cannot prove a room safe.
6. Deploy it. The page simulates the deploy first and shows the gas, the fee and the storage deposit. Your wallet then signs the package: Adena, or a throwaway key on a test network. The `gnokey` commands with the same numbers are always shown as another way.
7. Watch it go live and dig a way in from the Portal Hall. On Onyx and mainnet new code is parked for review first, and the page says so.

A room's page in the client runs the same check on the deployed source.

Tested end to end with a throwaway key on a local chain (`web/e2e/workshop.spec.ts`). Adena's source shows it signs package deploys, but this has not been run against the live extension.

The steps below do the same by hand.

**1. Write it.** A room is a realm that registers itself from its `init`. With the transcript in step 4, this one passes `gno test` on gno v1.8.1.

`gnomod.toml`:

```toml
module = "gno.land/r/<you>/lantern/v1"
gno = "0.9"
```

`lantern.gno`:

```go
package lantern

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: owner(cur), // you: the account that signs the addpkg
		Title: "The Lantern Room",
		Blurb: "A single lantern hangs from a chain. Pull it, if you dare.",
		Scene: "bg=brick;floor=wood;light=lantern@6,2;prop=chest@3,4",
		Verbs: "pull",
	}, nil, handle)
}

// gno test loads packages with no signer, and the world refuses an empty
// owner, so under test the room is yours by address.
func owner(cur realm) address {
	if a := cur.Previous().Address(); a != "" {
		return a
	}
	return "g1..." // your own address
}

// handle answers whatever the world does not: it runs in the player's
// transaction, under this realm's own authority, and the VM confines it.
// Say is what the player sees; Echo is what the others in the room hear.
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if ctx.Is("pull", "lantern") {
		r := kit.Say("The lantern swings; the chest creaks open.").
			Echo(ctx.Name+" pulls the lantern. The chest creaks open.").
			Show("chest", "open")
		if ctx.HasFlag("spark") { // one spark per player
			return r
		}
		return r.Then("A lantern spark drops into your hand.").
			Give("light", "lantern spark", "Warm in the hand.").
			Set("spark", "1").
			Solve()
	}
	return kit.Unknown(ctx)
}
```

The room keeps nothing in its own realm. Per-player progress is a flag that the world stores, and the open chest is scene state that everyone sees. So nobody who plays it pays this realm a storage deposit. `kit.Unknown` hands anything else back to the world, which answers in its own voice. The scene grammar (12 × 8 tiles; walls, floors, props, lights and their states; the twelve cells kept for exits) is in [`scene/v1/README.md`](gno/p/nym-warren001/scene/v1/README.md).

**2. Narrate with `Echo`.** A reply's lines are for the player who typed the command. Lines added with `Echo` go to everyone else in the room, marked `»`, before the output of their next command. Anyone who walks in later finds them under "Earlier here:". The player who acted never hears their own echo. A reply may carry at most 2 echoes of 140 bytes each, and the world keeps each one in the room's log at the acting player's deposit. So echo what the others should notice, not every command.

**3. Or compose templates.** [`templates/v1`](gno/p/nym-warren001/templates/v1/README.md) has `Door`, `ItemGate`, `Container`, `Riddle`, `Dialogue` and `Lock` (a combination that differs for every player), plus `Walk`. They are plain values with a pure `Handle(ctx) (kit.Reply, bool)`, and they keep their state in the player's flags and the scene. Its `doc.gno` has a complete room, and the launch rooms are written to be copied.

```go
func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	if r, ok := sphinx.Handle(ctx); ok { return r }
	if r, ok := gate.Handle(ctx); ok { return r }   // gates before Walk
	if r, ok := templates.Walk(ctx); ok { return r }
	return kit.Unknown(ctx)
}
```

**4. Test it with kittest.** Write the session down and replay it. Indented lines are substrings expected in order, and `!text` expects a refusal. The 20-line loop that plays a script goes in your `_test.gno`; copy it from [`kittest/v1/README.md`](gno/p/nym-warren001/kittest/v1/README.md).

```
# g1...yours: your address, the one owner() falls back to under test
g1...yours> @dig threshold east lantern west
alice> @join alice
  == The Threshold ==
bob> @join bob
alice> go east
  == The Lantern Room ==
bob> go east
alice> pull lantern
  The lantern swings; the chest creaks open.
  A lantern spark drops into your hand.
bob> look
  » alice pulls the lantern. The chest creaks open.
  alice solved The Lantern Room.
alice> pull lantern
  The lantern swings; the chest creaks open.
alice> inventory
  lantern spark (light, from The Lantern Room)
```

Run `gno test -v ./r/<you>/lantern/v1/` inside this repository's workspace (`gno/gnowork.toml`). Outside it, first run `gno mod download -remote-overrides gno.land=https://rpc.onyx.testnets.gno.land:443`, and again after every new import. That fetches the kit, templates and world as Onyx runs them (commit `3b45dfc`), which is what a room deployed to Onyx will meet.

**5. Deploy it** under a namespace your key can deploy to:

```sh
gnokey maketx addpkg -pkgpath gno.land/r/<you>/lantern/v1 -pkgdir ./lantern \
  -gas-fee 100000ugnot -gas-wanted 100000000 -max-deposit 5000000ugnot \
  -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 <your-key>
```

Measured: a room with code cost 28.0M gas and 13,475 B (1.35 GNOT of deposit); a scenery room cost 26.5M to 27.5M gas and 11.3 to 11.5 KB. About half of a small room's deposit is the world's record of it. The world accepts only the account that signs the `addpkg` as the owner. The slug is the last part of the path before `/vN` (`lantern`), with `-2` added if that slug is taken. On Onyx a new package may wait, parked, until the network enables it. The deposit is taken then, against the `-max-deposit` you sent, so don't send a tight cap.

**6. Get listed.** A room with neither a handler nor a describe func is listed at once. A room with code registers **unlisted**: nobody can dig into it or walk in, and its code runs for no one. A steward reads it and calls `Propose("list", "lantern", "<what you checked>")`. The [stewards' page](https://onyx.testnets.gno.land/r/nym-warren001/stewards/v1) lists what they check:

- it is public and stays as read;
- it makes visitors pay for nothing (it stores nothing on a visitor's command);
- it is not hostile;
- its owner cannot change it later.

Rooms waiting for review appear in the world's changelog.

**7. Dig a portal** from the Portal Hall, with your main key:

```sh
gnokey maketx call -pkgpath gno.land/r/nym-warren001/world/v1 -func Dig \
  -args portalhall -args lantern -args gno.land/r/<you>/lantern/v1 -args out \
  -gas-fee 50000ugnot -gas-wanted 50000000 -max-deposit 1000000ugnot \
  -broadcast -chainid onyx-1 -remote https://rpc.onyx.testnets.gno.land:443 <your-key>
```

Each builder gets one portal from the hall, counted by who dug it; `Undig("portalhall", "lantern")` moves it. A portal measured 14.7M gas (the hall's first) to 18.2M (its sixth) and about 4.1 KB (0.41 GNOT). From your own room you may dig to any listed room, and both ways between rooms you own.

<p>
<img src="docs/img/portalhall.png" alt="The Portal Hall on gnoweb after six builders dug portals; the room log shows a portal flaring as players step through" width="49%">
<img src="docs/img/map.png" alt="The world map on gnoweb: the launch rooms and seven builders' rooms, joined by corridors and portal threads" width="49%">
</p>

<sub>From the launch rehearsal on a local chain, after six builders had dug portals in from the Portal Hall.</sub>

**Keep it cheap for your visitors.** Your code runs in their transactions, so the measured advice in [design-core §9.8](docs/design-core.md) applies:

- Leave `describe` nil unless the text depends on the player: it runs on every look and every arrival.
- Declare `go` only for a gate: then every move out of the room runs your handler (12.1M gas to leave the library, against 8.3M to 8.4M for a plain move).
- Change scene state only when something visibly changes.
- Keep text printable ASCII.
- Never write state in `describe`.

## Architecture

| Package (`gno/`) | What it is |
|---|---|
| `p/nym-warren001/kit/v1` | The contract between the world and rooms: `Spec`, `Ctx`, `Reply` and its builders (`Say`, `Then`, `Echo`, `Go`, `Give`, `Take`, `Set`, `Clear`, `Show`, `Solve`), `Check`, `Validate`, the limits. No state, no callbacks. |
| `p/nym-warren001/grammar/v1` | The command parser: synonyms, directions, `'say` and `:emote`, item matching. Pure functions. |
| `p/nym-warren001/scene/v1` | Scene-spec parser and validator, and the pixel-art SVG renderer. |
| `p/nym-warren001/templates/v1` | Ready-made, stateless room behaviours (Door, ItemGate, Container, Riddle, Dialogue, Lock, Walk). |
| `p/nym-warren001/mapsvg/v1` | The world map and journey-card SVGs. |
| `p/nym-warren001/kittest/v1` | Transcript tests for room authors. Deployable; the loop that plays a script lives in the room's own test. |
| `p/nym-warren001/worldgas/v1` | Test only, never deployed: the world's gas and render goldens. |
| `r/nym-warren001/world/v1` | The world: players, rooms, items, the Threshold; `Join`, `Do`, `Dig` and the rest; JSON and SVG reads; `Render`. |
| `r/nym-warren001/stewards/v1` | The listing policy: a council of up to 9 stewards with a threshold. It lists and unlists rooms, moves the spawn and hands governance on. |
| `r/nym-warren001/rooms/*/v1` | The five launch rooms: commons, library, tinker, observatory, portalhall. |
| `r/nym-warren001/attacks/*/v1` | 22 hostile realms, 3 victim rooms and a stand-in policy, with the suite that plays them (28 filetests plus `TestPolicyRealm`). Never deployed. |
| `r/nym-warren001/fixtures/*/v1` | Test rooms. Never deployed. |
| `p/…/spike`, `r/…/spike` | The feasibility spikes run on Onyx before the build ([`docs/spikes.md`](docs/spikes.md)). Not part of the launch. |

Outside `gno/`: `web/` is the React and Vite client ([`web/README.md`](web/README.md)). `packages/session-signer` builds and signs `/vm.m_call`, `/auth.m_create_session` and `/auth.m_revoke_session` with `session_addr`. It sizes gas from a simulation, keeps keys in an encrypted IndexedDB vault and turns chain and wallet failures into typed errors ([`README`](packages/session-signer/README.md)). `tools/` holds `launch.sh`, which runs the whole launch and can safely be run again, plus `deploy.sh`, `chain.sh` and the sprite generator in `tiles/`. To start reading the Gno code, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). The design contracts are [`docs/design-core.md`](docs/design-core.md) (on chain) and [`docs/design-web.md`](docs/design-web.md).

**Off-chain services** (`services/`, TypeScript). None of them is needed to play, and none holds a master key.

| Service | What it does |
|---|---|
| [`services/resident`](services/resident/README.md) | The reference AI resident: a lamplighter who walks the Warren, greets newcomers, answers questions from what rooms actually say, and keeps a travelogue. It plays as a declared `[AI]` player and holds only a session key with a spend limit and an expiry. Every command it proposes must pass an allowlist before it is signed: `say`, `emote`, `look`, `examine`, `help`, `go` through an exit the room has, and the room's own verbs. Daily caps: 120 commands and 1.5 GNOT. The brain is a Claude model through the Anthropic API, with a scripted fallback that runs without an API key. |
| [`services/warden`](services/warden/README.md) | Reads world traffic and reports rooms that abuse visitors: storage charged to visitors (with bytes, GNOT and who paid), commands far above normal gas, and rooms that panic often. Rooms whose commands never grow their own storage get a "stateless" verdict. It holds no keys: for a room over a threshold it prints the `Flag` call for a person to sign. |
| [`services/notifier`](services/notifier/README.md) | Turns world events into pings for room owners: "someone escaped your room" (`Solved`), visitors, tips, digs, flags and new rooms. Sinks: console, a Discord-compatible webhook, a JSON webhook. Players' text is made inert before it reaches a channel (no mentions, links or markup), and a saved cursor keeps a restart from resending. |
| [`services/feed`](services/feed/README.md) | What the two watchers share: it reads the world's transactions and events from a tx-indexer (Onyx, mainnet) or straight from a node's RPC (a local chain), and keeps only events the world realm itself emitted. |

All three were run against a local gnodev chain with the Warren launched on it:
- **Resident:** it showed as `[AI]` on chain, and the world refused its session key every master-only call.
- **Warden:** it flagged the test room that charges visitors' storage and the one that panics.
- **Notifier:** it delivered `Solved`, `Enter` and `Tip`.

Not done yet: the resident's Claude path has only been tested against a mocked SDK, with no run on a real model, and none of the three has run against Onyx (where the world went live on 14 December) or mainnet.

**Scenes are data, not code.** A room hands the world a short spec, such as `bg=brick;floor=wood;light=lantern@6,2;prop=chest@3,4`. The world validates and stores it, then draws it (with state, exits and the players present) on every look without calling the room. The web client draws the same scene from `RoomJSON` with a TypeScript port, `web/src/scene/scene.ts`. Both renderers' sprite tables are generated by `tools/tiles/gen.mjs`. `scene/v1/parity_gen_test.gno` pins 34 TypeScript renders by length and SHA-256, plus 112 validation verdicts, against the Gno renderer. `web/test/scene.test.ts` checks that the client's SVG equals the world's `SceneSVG` byte for byte, for six rooms captured from a gnodev chain.

## Costs (measured)

Measured in a launch rehearsal on a local gnodev v1.8.1, with the same script and transactions as the real launch, test files included (they cost parse gas but no deposit). design-core §9.8 notes that Onyx matches gnodev gas within a few percent. Prices: 1 ugnot per 1,000 gas and 100 ugnot per byte stored. Fees are charged on the gas wanted, not the gas used.

**The launch** (`tools/launch.sh`): 28 transactions, **1,569.6M gas**, **2.04 GNOT** in fees, **386,274 B** stored (a **38.63 GNOT** deposit). **40.67 GNOT** in all. A second run sends 0 transactions.

The launch on Onyx (commit `3b45dfc`, read back from the chain and its indexer): 28 transactions, 1,391.6M gas used, **1.81 GNOT** in fees and **38.45 GNOT** of deposit, **40.26 GNOT** in all.

| Stored by the launch | Bytes | Deposit |
|---|---|---|
| `r/world` | 118,387 | 11.84 GNOT |
| `p/templates`, `r/stewards`, `p/mapsvg`, `p/scene` | 35,304 / 32,863 / 29,969 / 20,986 | 3.53 / 3.29 / 3.00 / 2.10 GNOT |
| `p/kit`, `p/grammar`, `p/kittest` | 13,515 / 12,709 / 8,191 | 1.35 / 1.27 / 0.82 GNOT |
| The five launch rooms | 16,815 to 20,165 each (91,994 in all) | 9.20 GNOT |
| The 15 calls (close, list, dig, open, spawn, policy, accept) | 22,356 | 2.24 GNOT |

**Playing** (gas used per transaction, and bytes stored):

| Action | Gas | Stored |
|---|---|---|
| `Join` | 8.3M to 8.6M | 2.5 KB (0.25 GNOT; most of it refunded on `Leave`) |
| `look` | 6.4M to 6.9M; 10.1M to 11.2M in a room with a describe func | 0 B |
| `help`, `who`, `@whoami`, `@source` | 6.2M to 6.6M | 0 B |
| `'hello` | 7.6M | 62 B |
| A move | 8.3M to 13.7M (more into a room with a describe func) | 70 to 600 B (most on a first visit) |
| `talk to warden` (an 18-node dialogue) | 12.5M to 13.1M | ~780 B the first time |
| A room verb that changes the scene | 14.8M | 607 B |
| A quest step that grants an item and solves the room | 11.0M to 17.3M | 1.4 to 2.4 KB |
| `give` / `home` | 10.2M / 8.5M to 8.6M | 74 B / 127 B |

The [tour on Onyx](#a-tour-with-receipts) ran up to 6% above these: `look` 7.0M, a say 8.0M, a move 8.6M to 13.9M, and the last quest step 18.1M.

The web client sets gas to the simulated amount × 1.2 + 500k, so a command costs about 0.01 to 0.02 GNOT in fees. No command in the rehearsal or the tour used more than 20M gas.

**A whole quest.** The Star Chart on Onyx, from `Join` to the chart, was 18 transactions: **0.26 GNOT** in fees and **1.15 GNOT** of storage deposit (0.25 for the player's record; most of the rest for the three items and the record of rooms visited and solved), **1.41 GNOT** in all.

**Building:** see step 5 (deploy) and step 7 (portal) above. The launch rooms locked 1.68 to 2.02 GNOT each in the rehearsal, and a portal about 0.41 GNOT, so a builder needs about 2.5 GNOT in all. A refused transaction still pays its fee.

## Tests

The Gno side has 98 test files (199 test functions and 66 filetests, the spikes' four included). With gno v1.8.1, from `gno/`:

```sh
gno test ./p/nym-warren001/... ./r/nym-warren001/...
gno lint ./p/nym-warren001/... ./r/nym-warren001/...
gno fmt -diff ./p/nym-warren001/... ./r/nym-warren001/...
```

A full run on a snapshot of this repository on 13 December 2026 passed every package with tests (18) in about 18 seconds; `gno lint` and `gno fmt -diff` were clean. The stewards' tests build on each other, so run that package whole: `-run TestCouncil` alone fails.

Web client and session signer (Node 22+), from the repository root:

```sh
npm install
npm run build && npm test && npm run lint
npm run e2e                                              # Playwright against a fresh gnodev it starts and stops
npm run test:integration -w @warren/session-signer       # session grants, limits, expiry and revocation on gnodev
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all of the above on every push. It builds gno v1.8.1 from its tag ([`tools/ci/gno-toolchain.sh`](tools/ci/gno-toolchain.sh)) and checks that the generated sprite tables are current. A nightly job ([`smoke.yml`](.github/workflows/smoke.yml), [`tools/ci/smoke.mjs`](tools/ci/smoke.mjs)) makes read-only checks against Onyx and mainnet. For each Warren package it records whether it is live, parked or absent, and for each live one whether its reads answer. It also compares the code on chain with the repository and publishes the results as the run's receipt.

## Run the web client locally

You need Node 22+, Go, `gnodev` and `gnokey` in `$(go env GOPATH)/bin`, bash and jq.

```sh
npm install
# 1. a local chain with the Warren launched as on a real network, plus test rooms and players
WARREN_RPC_PORT=26657 WARREN_WEB_PORT=8888 npm run node:dev -w @warren/web
# 2. the app against it, in another terminal; then open http://127.0.0.1:5181
VITE_WARREN_NETWORK=local npm run dev -w @warren/web
```

`node:dev` signs with gnodev's public `test1` key, so it is for local chains only. Network settings and the Adena setup are in [`web/README.md`](web/README.md).

## Limits

- **Room code can charge its visitors.** A room's handler may write its own state in your transaction. You pay that deposit, and the room's owner can later free the bytes and collect the refund. Interrealm v2 has no read-only call, so the world cannot prevent this. What limits it: rooms with code stay unlisted until reviewed, and every command the client sends caps storage at 0.5 GNOT. gnoweb's transaction forms set no cap. The warden ([`services/warden`](services/warden/README.md)) reads the chain's storage-deposit events and reports rooms that do this, with the transactions as evidence.
- **No outside room yet.** All five room realms were deployed by the launch key. The world is built for rooms by other people, and the first one has not been built.
- **Review is people.** The launch council is one steward (the launch key) with a threshold of 1. On Onyx the admin listed the five launch rooms before the council took over, so the council's only act there is accepting governance. A listed room can still change its words through `UpdateRoom`; the stewards check for that, but nothing in the world enforces it.
- **A room's owner is whoever signed its registration.** A wallet tricked into signing a call into a hostile realm that has not registered yet can be named as that room's owner. That wallet pays the transaction's fee and storage deposit, as for anything it signs; nothing else of its own moves, and the room can be handed on, but the name is on it.
- **Counts rest on accounts.** Visitors, solves, flags and first solvers can be inflated with many accounts. A departed player's name can be taken. Slugs are first come, first served, except the launch rooms'.
- **Player text is only cleaned, not moderated.** Only rooms can be unlisted. A full floor (32 items) burns its oldest item.
- **Every command is a transaction.** Onyx makes a block about every 3.6 s and mainnet every 3.5 s (20,000 blocks each, measured 14 December 2026), so a command takes 1 to 6 s. Each costs about 0.01 to 0.02 GNOT in fees, and the storage it adds is a deposit on top ([Costs](#costs-measured)).
- **Adena.** The one-approval grant (`Join` plus `m_create_session` in one `DoContract`) was built from Adena v1.23.0's source and tested against a stand-in. It has not yet been confirmed with the live extension in a browser. If Adena cannot make sessions, Join takes two approvals and Warren falls back to wallet mode. Wallet-less play needs the captcha-gated faucet.
- **The session key lives in the browser,** encrypted in IndexedDB. That does not protect it from code running in the page. Its scope (this world only; by default 5 GNOT a day for 7 days) bounds what it can lose.
- **`gno test` cannot fake a session,** so the session gate is checked on gnodev (integration and e2e tests) and by the [tour on Onyx](#a-tour-with-receipts), not in the Gno suite.

## What's next

- **Mainnet**: `tools/launch.sh -n mainnet` sends the same 28 transactions, and a second run must send none. Planned before 18 December 2026.
- **Grow the council**: add stewards (`addmember`) and raise the threshold.
- **Not built yet**:
  - A resident, warden and notifier running against a live network. The services exist ([Architecture](#architecture)) and were run on a local chain. The world is live on Onyx now, so they start there next, and on mainnet after its launch.
  - A sponsored faucet drip for one-click testnet play.
- **Confirm Adena** with the live extension: the session grant and the Workshop's package deploy. Both follow Adena's API and source, and both are tested only against a stand-in.
- **A successor world**, when one is needed. The stewards name it once (`SetSuccessor`, an offer the new world accepts with `AcceptSuccessor`). From then on v1 stands still: `Do` answers every command with where the Warren went, and nothing that changes the world is accepted, while `Leave`, tips and room transfers keep working. The successor takes each room's code with `Handover` (only it may call that), and the rest from `RoomJSON` and each player's `PlayerJSON`, whose `progress` lists the rooms they have been in, their visits, solves and flags, so nobody is rewarded twice. `kit.Check` accepts any world under `gno.land/r/nym-warren001/world/`, so rooms need no redeploy.

## License

MIT: see [LICENSE](LICENSE).
