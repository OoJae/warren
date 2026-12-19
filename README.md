# Warren

[![ci](https://github.com/OoJae/warren/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/OoJae/warren/actions/workflows/ci.yml)

**A shared world in pixel art and text, built so that strangers can add rooms to it safely.** A room is a realm. The world keeps the room's crossing function, calls it inside the player's transaction, and applies nothing from the reply until it has checked it against its own records. Built on Gno.land.

![The web client: seven players in the Commons; one makes a wish and the room's own code tells everyone](docs/img/play.png)

<sub>The web client on a local chain with seeded test players. The scene is drawn from on-chain data, the terminal shows what the world answered, and a line marked `»` is something the room's own code told everyone in it.</sub>

| | |
|---|---|
| **Web client** | https://warren-bbn.pages.dev (points at the Onyx testnet; the game itself is at https://warren-bbn.pages.dev/play) |
| **Web client on mainnet** | https://mainnet.warren-bbn.pages.dev (ghosts walk free; joining takes Adena and GNOT, and **Play** offers the Onyx client for free play) |
| **Play on gnoweb (Onyx testnet)** | https://onyx.testnets.gno.land/r/nym-warren001/world/v1 |
| **Mainnet** | **Live since 18 December 2026:** https://gno.land/r/nym-warren001/world/v1, 17 rooms. Front page: https://gno.land/r/nym-warren001/home |
| **The stewards (who list rooms)** | https://onyx.testnets.gno.land/r/nym-warren001/stewards/v1 (Onyx), https://gno.land/r/nym-warren001/stewards/v1 (mainnet) |

## Try it

Everything here runs on the Onyx testnet, in a browser, with nothing to install.

1. Open https://warren-bbn.pages.dev and click **Walk in as a ghost**, or go straight to https://warren-bbn.pages.dev/play. You are a ghost in the Commons: walk with `n`/`s`/`e`/`w` or click a doorway, and type `look`, `help` or `talk to warden`.
2. A command a ghost cannot run is tried against the room's deployed code as a simulation, up to 20 of them. The command you typed is marked `trial · simulated · not saved · 1 of 20`, and what the world answers `trial · not saved`. Nothing is signed or saved.
3. To join without a wallet, press **Play** (top right on the game's pages) and choose **Play on testnet without a wallet**. The page makes a throwaway key in your browser and shows its address. Open https://faucet.gno.land, choose Onyx, paste the address and solve the captcha; the page moves on once the key holds 1 GNOT. Joining needs about 0.34 GNOT on the account: the Join on Onyx stored 0.2532 GNOT and paid 0.0114 GNOT in fees ([the tour](#a-tour-with-receipts), transaction 1), and the client's simulation holds back up to 0.08 GNOT of gas before it sends.
4. With a wallet instead, install Adena (https://adena.app) and choose **Connect Adena**, with an Onyx account funded from the same faucet. The one-approval Join through Adena has been tested only against a stand-in for the extension so far ([Limits](#limits)), so the way without a wallet is the one to try first.
5. Then the quest: `talk to warden`, choose 2, and follow the Star Chart ([Play](#play)).

More on the site: how one command runs, https://warren-bbn.pages.dev/how-it-works; building a room, https://warren-bbn.pages.dev/builders, and the Workshop, https://warren-bbn.pages.dev/build; AI agents, https://warren-bbn.pages.dev/agents.

## In four lines

- The world realm, `gno.land/r/nym-warren001/world/v1`, stores each room's handler (a crossing closure the room registered from its own `init`) and calls it whenever a player's command reaches that room: `r.handle(cross(cur), ctx)`. One transaction runs the world's code and a stranger's.
- The VM confines that stranger to their own realm, and the world checks every reply against its own records before applying any of it.
- Ghosts walk in with no wallet. In the web client a ghost can also try up to 20 commands as simulations of the rooms' deployed code, labelled `trial · simulated · not saved` on the command and `trial · not saved` on the answer; nothing is saved. Players join with one transaction, then play through a session key, with no pop-ups.
- Builders deploy a room. A room with code runs for nobody until the stewards, a council realm with a threshold (one steward today), have read that code and listed it. The builder then digs a portal into the room from the Portal Hall or one of its two wings.

The launch world has six rooms: the Threshold (built into the world), the Commons (where newcomers arrive and the Warden answers questions), the Lamplit Library, the Tinker's Workshop, the Observatory and the Portal Hall. A quest, **The Star Chart**, runs through three of them. On Onyx, twelve more rooms from this repository were placed and listed on 14 December, so the world there has 18 ([Rooms beyond the launch](#rooms-beyond-the-launch)).

### On chain since 2 December 2026

| When (UTC) | What | Record |
|---|---|---|
| 2 Dec 2026, 18:57 | The namespace `nym-warren001` is registered on Onyx | block 1,578,634, [`FE0y8utS+VQb5lxd5MZFiQ7PVh96nl/R8aLYWx/Hnkc=`](https://rpc.onyx.testnets.gno.land/tx?hash=FE0y8utS%2BVQb5lxd5MZFiQ7PVh96nl%2FR8aLYWx%2FHnkc%3D) |
| 2 Dec 2026, 19:02 | Spike (a): Warren's test world calls a room realm's handler (`pull`) through a stored crossing function ([docs/spikes.md](docs/spikes.md)) | block 1,578,704, [`Bu5VwlnKYMI0g+LCYqqKpsf9iC1dYcCIwgHkRoDadG0=`](https://rpc.onyx.testnets.gno.land/tx?hash=Bu5VwlnKYMI0g%2BLCYqqKpsf9iC1dYcCIwgHkRoDadG0%3D) |
| 13 and 14 Dec 2026 | The Warren's 13 packages are submitted, enabled and launched on Onyx | [Launch transactions](#launch-transactions) |
| 14 Dec 2026 | A whole quest is played through a session key, 19 transactions | [A tour with receipts](#a-tour-with-receipts) |
| 14 Dec 2026 | The front page `r/nym-warren001/home` goes live on Onyx; `p/window` and twelve more rooms follow, and the stewards list the twelve | [Rooms beyond the launch](#rooms-beyond-the-launch) |
| 16 Dec 2026, 15:00 | The 14 launch packages and the 12 beyond the launch are submitted to mainnet | blocks 2,328,047 to 2,328,228 |
| 17 and 18 Dec 2026 | Review parks the world and the stewards; both are fixed for gno v1.9.0 and resubmitted | blocks 2,352,526, 2,352,528 and 2,369,124 |
| 18 Dec 2026, 12:44 to 13:54 | The world goes live on mainnet, then the rest; the stewards take governance, list the rooms and set the spawn | [Launch transactions](#launch-transactions) |

## Why this needs Gno

- **Stored crossing callbacks (interrealm v2).** `RegisterRoom(cur, spec, describe, handle)` keeps the room's `func(cur realm, ctx kit.Ctx) kit.Reply`. When a command reaches the room, `callRoom` in `world.gno` calls it as `r.handle(cross(cur), ...)` while it holds a re-entrancy lock. The closure runs as the room's realm, so it can write the room's own state and nothing else. When a hostile room kept the `ctx` slices and wrote to them in a later transaction, the VM refused, because those objects belong to the world's realm (`attack_hoard`). There is no sandbox of our own: the realm boundary does that job.
- **Identity comes from the call stack, never from arguments.** Every player entry point requires `cur.Previous().IsUserCall()`. `RegisterRoom` registers only the calling realm's own path, and only for code under `gno.land/r/`. A room's handler starts with `kit.Check(ctx, cur)`, which refuses any caller outside `gno.land/r/nym-warren001/world/` and any `ctx` meant for another room. No function takes an address to learn who is calling.
- **Provenance is a package path.** The world stamps each item with the path of the realm that minted it. So one author's room can open a gate only for an item that another author's realm made: `templates.ItemGate{Issuer: "gno.land/r/nym-warren001/rooms/tinker/v1", Kind: "lens"}`. The Star Chart is three realms that work together this way. A look-alike item minted anywhere else is refused, and the refusal says why.
- **Other realms can build on a player's record.** Another realm can admit only players who finished a Warren quest with one typed call to this repository's world, `world.Solved(addr, "gno.land/r/nym-warren001/rooms/observatory/v1")`, 4.5M to 4.9M gas on a local chain, with no JSON to parse ([docs/world-reads.md](docs/world-reads.md); `fixtures/stargazers/v1` is such a realm, with a test). Onyx's world predates these reads.
- **The code that runs is the code you can read.** Typing `@source` in any room prints its gnoweb `$source` link. A room with code registers unlisted and runs for nobody until a steward has read its deployed source and listed it. Review means reading what is on chain.
- **Session accounts.** One wallet approval sends `Join` and `/auth.m_create_session` together. The session key may only call `vm/exec:gno.land/r/nym-warren001/world/v1`, has a daily spending limit and an expiry, and the world still sees the player's own address as the caller. Through `runtime.GetSessionInfo()` the world refuses the main-key-only actions (`give`, `drop`, `Join`, `Dig`, …) from a session key.
- **gnoweb is a full client.** `Render` serves the home page, a ghost page for every room, maps and journeys as Markdown with SVG data URIs. Render never calls room code: it draws only what the world has stored.

## The authority model

A room's code runs in a player's transaction under the room's own authority. Each row below names the tests that pin it. Most play a hostile realm from `gno/r/nym-warren001/attacks/` against the world and assert the exact refusal; their filetests are in `gno/r/nym-warren001/attacks/suite/v1/filetests/`. The session-key row is pinned by TypeScript tests on gnodev, and the governance row also by the stewards' own page filetest.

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
| make visitors pay its storage deposit, then collect the refund | **The world cannot stop this:** interrealm v2 has no read-only call. Rooms with code stay unlisted until the stewards have read them, and the web client caps every command with `max_deposit` (gnoweb's own forms and gnomcp's `gno_call` send no cap: none of 20 gnomcp transactions read back from a local chain carried one) | `attack_leech_filetest.gno` measures the cost; `attacks/siphon` waits unlisted in `TestPolicyRealm` |

Also pinned: look-alike and unnameable items (`attack_lookalike`, `attack_unnameable`), flag stuffing and first-solver gaming across `Leave` (`attack_reflag`, `attack_resolve`), upper-case owner addresses (`attack_upperowner`), `Leave` and item identity (`attack_leave`), digging into someone else's room (`attack_backdig`), and player-index grinding, now bounded by B+ trees under each hash shelf (`attack_grind`, `attack_spread`).

## Verify it in one minute

**In a browser (gnoweb, Onyx):**

- The namespace's front page (`r/nym-warren001/home`): https://onyx.testnets.gno.land/u/nym-warren001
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
q "$W.JournalJSON()" | jq '.[-6:]'                                # the latest changes to the world's shape and government
gnokey query vm/qfile -remote "$RPC" -data gno.land/r/nym-warren001/rooms/library/v1         # the room's files
gnokey query vm/qpkgmeta_json -remote "$RPC" -data gno.land/r/nym-warren001/world/v1        # status and the submitting key
```

**In a room:** `@source` prints the room's code link, `@exits` shows where each exit leads, and `@whoami` says whether that command was signed with a session key or your main key.

**For a code reviewer:** [REVIEW.md](REVIEW.md) answers the upstream audit harness and its 11-case checklist with files, lines and tests, then lists the code's limits and counts anyone can redo.

### Launch transactions

The launch on Onyx was 28 transactions from the launch key. The 13 packages were submitted on 13 December 2026 (blocks 1,836,941 to 1,837,279), and the network's review enabled them over the next five hours. The 15 calls followed on 14 December (blocks 1,842,180 to 1,842,225). Each hash links to the node's own record of that transaction. The front page, `r/nym-warren001/home`, was not in that launch: the same key deployed it on Onyx later on 14 December (block 1,854,303). The mainnet launch was 30 transactions from the same key, in another order. It registered `nym-warren001` and submitted the 14 packages, the front page `r/nym-warren001/home` among them, on 16 December 2026 (blocks 2,328,047 to 2,328,086). Review enabled the six `p/` packages within two hours and parked the world and the stewards until they passed `gno test` on gno v1.9.0, which mainnet runs, and the reviewers' checks. Both were changed here, following the reviewers' notes (`415b219`, `faa4005`), and resubmitted over their parked copies, three transactions outside the launch. The world went live at 12:44 UTC on 18 December and the Threshold was closed at once (block 2,370,058); the other seven went live an hour later, and the stewards took governance, listed the five rooms and set the spawn, each with a recorded reason (blocks 2,370,995 to 2,371,026).

Onyx's 13 launch packages are the code of commit `3b45dfc`. A package on Gno.land cannot be replaced at its path, so what changed after that submit is in this repository and goes to mainnet: the freeze pass (`ed27917`: rooms handed over to a successor world, player progress in `PlayerJSON`, and that commit's other fixes, the kit's among them), and two later commits to the world, its typed reads `Solved`, `Holds`, `NameOf` and `SolvesOf` (`873d91a`) and a fix to `Solved` (`4c4b158`). The nightly smoke job lists the difference file by file.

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

<details>
<summary>The 30 launch transactions on mainnet, and the 3 resubmits (·)</summary>

| # | Transaction | Block | Tx hash |
|---|---|---|---|
| 1 | `Register(nym-warren001)` in `r/sys/namereg/v0` | 2328047 | [`tO2OENy4WCawhJfKXO/iPPatldsG7jJbzn7YAPEhTWc=`](https://rpc.gno.land/tx?hash=tO2OENy4WCawhJfKXO%2FiPPatldsG7jJbzn7YAPEhTWc%3D) |
| 2 | addpkg `p/nym-warren001/kit/v1` | 2328060 | [`8Stsijp5mAX/BI32gIZuOW5jSQ9rPWD5mLx5W6SgDGw=`](https://rpc.gno.land/tx?hash=8Stsijp5mAX%2FBI32gIZuOW5jSQ9rPWD5mLx5W6SgDGw%3D) |
| 3 | addpkg `p/nym-warren001/grammar/v1` | 2328062 | [`QIOckRtJKLq8PifpdaiMHOO1hQrAk/OGuPRfg3TLlIk=`](https://rpc.gno.land/tx?hash=QIOckRtJKLq8PifpdaiMHOO1hQrAk%2FOGuPRfg3TLlIk%3D) |
| 4 | addpkg `p/nym-warren001/scene/v1` | 2328064 | [`916V/STHcFB/j3AYxADT419ZSI35+/RRdJErkc+OPZg=`](https://rpc.gno.land/tx?hash=916V%2FSTHcFB%2Fj3AYxADT419ZSI35%2B%2FRRdJErkc%2BOPZg%3D) |
| 5 | addpkg `p/nym-warren001/templates/v1` | 2328067 | [`MhDfsqisL74+DlC2ncYxZEFaDnmuvuNlc65psPBAmDM=`](https://rpc.gno.land/tx?hash=MhDfsqisL74%2BDlC2ncYxZEFaDnmuvuNlc65psPBAmDM%3D) |
| 6 | addpkg `p/nym-warren001/mapsvg/v1` | 2328069 | [`OXl4O2gTlCIYI90de3jLKd+9vQXzwnL5qnqx0Xl9+Fc=`](https://rpc.gno.land/tx?hash=OXl4O2gTlCIYI90de3jLKd%2B9vQXzwnL5qnqx0Xl9%2BFc%3D) |
| 7 | addpkg `p/nym-warren001/kittest/v1` | 2328071 | [`7Xjvk2GUNuTolrOaO/mQx6L1i9Jsq2SJvm3q1nwl8Tg=`](https://rpc.gno.land/tx?hash=7Xjvk2GUNuTolrOaO%2FmQx6L1i9Jsq2SJvm3q1nwl8Tg%3D) |
| 8 | addpkg `r/nym-warren001/world/v1` | 2328073 | [`RtOtiUH+gvT5knyjrpR6A67LXwPbarpVCjJ/VcxpjdE=`](https://rpc.gno.land/tx?hash=RtOtiUH%2BgvT5knyjrpR6A67LXwPbarpVCjJ%2FVcxpjdE%3D) |
| 9 | addpkg `r/nym-warren001/stewards/v1` | 2328075 | [`b9Rbdg7f6MsGr5ZpdDT+eKIU44SPYDCr7Lqof1UMb3A=`](https://rpc.gno.land/tx?hash=b9Rbdg7f6MsGr5ZpdDT%2BeKIU44SPYDCr7Lqof1UMb3A%3D) |
| 10 | addpkg `r/nym-warren001/rooms/commons/v1` | 2328077 | [`g9Mpyl1NaV+NB3Pn2RFdF3NgbMYv1cWpsenxe3ucvTA=`](https://rpc.gno.land/tx?hash=g9Mpyl1NaV%2BNB3Pn2RFdF3NgbMYv1cWpsenxe3ucvTA%3D) |
| 11 | addpkg `r/nym-warren001/rooms/library/v1` | 2328079 | [`9DAGHwo16sXdpPbRU6rinbNY8lIa81rw0DZ9MxvPe+s=`](https://rpc.gno.land/tx?hash=9DAGHwo16sXdpPbRU6rinbNY8lIa81rw0DZ9MxvPe%2Bs%3D) |
| 12 | addpkg `r/nym-warren001/rooms/tinker/v1` | 2328081 | [`dcNddJw1uKeNkOrZ0Zhnang/oNJeRDzbyOgvhPzCuq4=`](https://rpc.gno.land/tx?hash=dcNddJw1uKeNkOrZ0Zhnang%2FoNJeRDzbyOgvhPzCuq4%3D) |
| 13 | addpkg `r/nym-warren001/rooms/observatory/v1` | 2328083 | [`1ZQKp0xH7mX/nrEAhG/8fsSx5Njxm3bSd2GbsgFHSkI=`](https://rpc.gno.land/tx?hash=1ZQKp0xH7mX%2FnrEAhG%2F8fsSx5Njxm3bSd2GbsgFHSkI%3D) |
| 14 | addpkg `r/nym-warren001/rooms/portalhall/v1` | 2328084 | [`BlOH/Dnfj8LUPOKwhRBVo5mgJb8gUrNzik5zWaAbc6w=`](https://rpc.gno.land/tx?hash=BlOH%2FDnfj8LUPOKwhRBVo5mgJb8gUrNzik5zWaAbc6w%3D) |
| 15 | addpkg `r/nym-warren001/home` | 2328086 | [`jwSyvLbwsaQHMMEfsAhMOhv+dcSMIcfzp5Nc48pGjGQ=`](https://rpc.gno.land/tx?hash=jwSyvLbwsaQHMMEfsAhMOhv%2BdcSMIcfzp5Nc48pGjGQ%3D) |
| · | addpkg `r/nym-warren001/world/v1` again, over its parked copy | 2352526 | [`koruP8WTLWY17U3VyJIQRyQmAOkvAbLJl5d8H0o5Gb4=`](https://rpc.gno.land/tx?hash=koruP8WTLWY17U3VyJIQRyQmAOkvAbLJl5d8H0o5Gb4%3D) |
| · | addpkg `r/nym-warren001/stewards/v1` again, over its parked copy | 2352528 | [`yAGW0m/6LV+Vhf27vh+f/CtuR9JpeZrstOezMwJWJTM=`](https://rpc.gno.land/tx?hash=yAGW0m%2F6LV%2BVhf27vh%2Bf%2FCtuR9JpeZrstOezMwJWJTM%3D) |
| · | addpkg `r/nym-warren001/world/v1` again, over its parked copy | 2369124 | [`1E7pbvPbP4wAKv0361Ig+kOKv8jednEUNOqOMC5J5oM=`](https://rpc.gno.land/tx?hash=1E7pbvPbP4wAKv0361Ig%2BkOKv8jednEUNOqOMC5J5oM%3D) |
| 16 | `SetOpen(threshold, false)` | 2370058 | [`ofgdeY18XIfUdOR6SEmr/W+yaUxOI4P1tv/yzV92iYE=`](https://rpc.gno.land/tx?hash=ofgdeY18XIfUdOR6SEmr%2FW%2ByaUxOI4P1tv%2FyzV92iYE%3D) |
| 17 | `SetPolicy(r/nym-warren001/stewards/v1)`, an offer | 2370995 | [`YTDAkhQfi4aswlQP3zz5gyDt7WNesQEb0nVbwEhtwkc=`](https://rpc.gno.land/tx?hash=YTDAkhQfi4aswlQP3zz5gyDt7WNesQEb0nVbwEhtwkc%3D) |
| 18 | `stewards.Propose("accept", …)`: the council takes up governance | 2370997 | [`/N+98AJ/Xp/jfOmFkxjOMROiuvdcsttJK/yUh16Eyis=`](https://rpc.gno.land/tx?hash=%2FN%2B98AJ%2FXp%2FjfOmFkxjOMROiuvdcsttJK%2FyUh16Eyis%3D) |
| 19 | `stewards.Propose("list", commons)` | 2370999 | [`GtN65k0jyq+J/ge+zAFzM1flkaRe7dB7QtbgqYkskCE=`](https://rpc.gno.land/tx?hash=GtN65k0jyq%2BJ%2Fge%2BzAFzM1flkaRe7dB7QtbgqYkskCE%3D) |
| 20 | `stewards.Propose("list", library)` | 2371002 | [`tQCbLX/ayT4Xzm4RBrOlDG8uB2vtn3G6q22TRA4YWAg=`](https://rpc.gno.land/tx?hash=tQCbLX%2FayT4Xzm4RBrOlDG8uB2vtn3G6q22TRA4YWAg%3D) |
| 21 | `stewards.Propose("list", tinker)` | 2371005 | [`aI/rFSWgG9MtK/TUk3CcPb4VTHhl5ZDMckcfMcn0iTA=`](https://rpc.gno.land/tx?hash=aI%2FrFSWgG9MtK%2FTUk3CcPb4VTHhl5ZDMckcfMcn0iTA%3D) |
| 22 | `stewards.Propose("list", observatory)` | 2371008 | [`XbGWyzt77bbGQFlCVXqIUAAB/b7PS2zcM6FmIJiqyYM=`](https://rpc.gno.land/tx?hash=XbGWyzt77bbGQFlCVXqIUAAB%2Fb7PS2zcM6FmIJiqyYM%3D) |
| 23 | `stewards.Propose("list", portalhall)` | 2371011 | [`6nbJW+wmy8es2nSvV4k5jNEqV6uZJ+C8VpnOLNnZrqY=`](https://rpc.gno.land/tx?hash=6nbJW%2Bwmy8es2nSvV4k5jNEqV6uZJ%2BC8VpnOLNnZrqY%3D) |
| 24 | `Dig(threshold, north, commons, south)` | 2371014 | [`OWGuqZPKF/AlycR1AYCa7aiAG0TxoMEHLEZfF/cQnyA=`](https://rpc.gno.land/tx?hash=OWGuqZPKF%2FAlycR1AYCa7aiAG0TxoMEHLEZfF%2FcQnyA%3D) |
| 25 | `Dig(threshold, east, library, west)` | 2371016 | [`5RBqkDH1DBBgRbPx+wv2tTc4RtpM5JbuT+KTTAC4chU=`](https://rpc.gno.land/tx?hash=5RBqkDH1DBBgRbPx%2Bwv2tTc4RtpM5JbuT%2BKTTAC4chU%3D) |
| 26 | `Dig(threshold, west, tinker, east)` | 2371019 | [`JVv6iScT89E2eAwPAHtj7yLwPPOTjWSSOamhXZuiRKg=`](https://rpc.gno.land/tx?hash=JVv6iScT89E2eAwPAHtj7yLwPPOTjWSSOamhXZuiRKg%3D) |
| 27 | `Dig(threshold, south, portalhall, north)` | 2371021 | [`HWaNMRJHPZw0B8jv/dghYJHtwYXjsLjEluaWkrWHA1E=`](https://rpc.gno.land/tx?hash=HWaNMRJHPZw0B8jv%2FdghYJHtwYXjsLjEluaWkrWHA1E%3D) |
| 28 | `Dig(library, up, observatory, down)` | 2371023 | [`+L6pK/9Kvh4Zky18ecXLtB2gOZfNxZp+q5GkzEuOdhI=`](https://rpc.gno.land/tx?hash=%2BL6pK%2F9Kvh4Zky18ecXLtB2gOZfNxZp%2Bq5GkzEuOdhI%3D) |
| 29 | `SetOpen(portalhall, true)` | 2371025 | [`q7RFgjb5cdoU6b56ue/TAHAs3frOWcfmjk7ZhLglPMg=`](https://rpc.gno.land/tx?hash=q7RFgjb5cdoU6b56ue%2FTAHAs3frOWcfmjk7ZhLglPMg%3D) |
| 30 | `stewards.Propose("spawn", commons)` | 2371026 | [`KENLJFg36reFM9b3XT/quVJEVHMKcYT9Mmxx3K9p/oY=`](https://rpc.gno.land/tx?hash=KENLJFg36reFM9b3XT%2FquVJEVHMKcYT9Mmxx3K9p%2FoY%3D) |

</details>

### Rooms beyond the launch

[`tools/extras.sh`](tools/extras.sh) places the rooms built after the launch, signed by the launch key, in four groups: `weekly` (`p/window`, the Almanac, the Belfry and the Portal Hall's two wings), `ai` (the Lamp Door and the Lantern Hall), `gallery` (the Rogues' Gallery; Onyx and local chains only) and `arc` (the Lost Index and the Keystone Vault). It names every room by its package path, never by its slug, has the stewards list each room with code with a written reason, and digs it in. Each step reads the chain first and does only what is missing, so a second run sends nothing.

On Onyx on 14 December 2026, `tools/extras.sh -n onyx weekly ai gallery arc` sent 42 transactions (13 addpkg, 12 listings, 15 digs, 2 opens): **27.84 GNOT** in all, of which 21.21 GNOT were package deposits, 5.07 GNOT the digs, 0.51 GNOT the listings and 1.05 GNOT fees. A second run sent nothing. The world there has 18 rooms, all registered by the launch key, and at 13:35 UTC the [stewards' page](https://onyx.testnets.gno.land/r/nym-warren001/stewards/v1) showed 13 acts: accepting governance (#1) and listing the twelve rooms (#2 to #13), each with its reason.

On mainnet, `tools/extras.sh -n mainnet weekly ai arc` submitted its 12 packages on 16 December 2026 (blocks 2,328,208 to 2,328,228), waited for the launch, and on 18 December placed the eleven rooms in 27 calls (11 listings, 14 digs, 2 opens; blocks 2,371,051 to 2,371,123): 39 transactions in all, with no failure. The world there has 17 rooms, all registered by the launch key, and its [stewards' page](https://gno.land/r/nym-warren001/stewards/v1) shows 18 acts: accepting governance (#1), listing the five launch rooms (#2 to #6), setting the spawn (#7) and listing the eleven rooms beyond the launch (#8 to #18), each with its reason.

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

**Web client** ([warren-bbn.pages.dev](https://warren-bbn.pages.dev)). The front page, `/`, shows the rooms one under another as you scroll; **Walk in as a ghost** there, or https://warren-bbn.pages.dev/play, takes you into the Commons as a ghost: walk with `n`/`s`/`e`/`w` or click a doorway. Ghost reads are free queries. On a build with a trial account (the client at warren-bbn.pages.dev has one, on Onyx), a command a ghost could not run is tried as a simulation of the deployed room code, as a guest of a funded trial account: at most 20, never saved. The command's own line is labelled `trial · simulated · not saved` with the count (`1 of 20`), and every line of the answer `trial · not saved`. `give`, `drop`, `tip`, `leave`, `say` and `emote` are refused, and any failure falls back to the nudge to join. The scene and the side panel keep showing the saved world. **Play**, at the top right of the game's pages, offers two ways in:

- **Play on testnet without a wallet.** A throwaway key made in your browser, which signs every command itself. Testnet only. The page shows its address and links https://faucet.gno.land: choose Onyx, paste the address and solve the captcha, and the page moves on once the key holds 1 GNOT.
- **Connect Adena** (install it from https://adena.app). One approval signs one transaction holding `Join(name)` and a session grant. The Join dialog shows the cost before you sign: about 2.5 KB stored, a 0.25 GNOT deposit, most of it returned if you leave, plus gas. The session key is made in your browser. It can only call the world, spend at most 5 GNOT a day (the default), and it stops after 7 days. You can revoke it from the session panel. This path has been tested against a stand-in for the extension, not yet with the live extension ([Limits](#limits)).

Either way, the account needs about 0.34 GNOT to join: the deposit, and up to 0.08 GNOT of gas while the Join is checked. Playing on stores more: the whole Star Chart locked 1.15 GNOT and paid 0.26 GNOT in fees on Onyx ([Costs](#costs-measured)).

<img src="docs/img/join.png" alt="The Join dialog: the cost before signing, then one approval for a play session" width="70%">

The client simulates every command first, so a refusal costs nothing, and signs with `max_deposit` set to 0.5 GNOT. `give` and `drop` go to your wallet for an approval, because a session key could otherwise give away what you hold.

**On gnoweb**, the home page has **Walk in as a ghost** and **Join and play**. gnoweb's transaction forms send no deposit cap, so in rooms with code use the web client or gnokey with `-max-deposit`. The ghost page of every room with code carries that warning.

**With gnokey** (fund the key first at https://faucet.gno.land, choosing Onyx):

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

## For AI agents

An AI agent can play as a declared AI resident; the world then labels it `[AI]` in every room, in what it says, on the players page and on its own page. [AGENTS.md](AGENTS.md) and [docs/agents/SKILL.md](docs/agents/SKILL.md) describe three ways in, and [`services/mcp`](services/mcp/README.md) is an MCP server that plays through a session key its operator grants and never holds a main key. **Tested on local chains only:** no agent has played on Onyx through these steps yet. On mainnet an agent only reads.

## Build a room

**The quick way is the Workshop** on the web client's Build page, https://warren-bbn.pages.dev/build (what a room is and how the Workshop goes: https://warren-bbn.pages.dev/builders). It takes a room from a template to a live realm in seven steps:

1. Pick a template: Door, Container, Dialogue, Riddle, Item gate, Per-player lock or Scenery.
2. Name the room.
3. Edit its code in the page.
4. Sketch its scene, drawn by the same renderer the world uses.
5. Check it. The check reads the code as the chain, the world, the kit and the templates would, and names the line that is wrong. It reads source only, so it cannot prove a room safe.
6. Deploy it. Your wallet signs the package: Adena, or a throwaway key on a test network. With a throwaway key the page simulates the deploy first and shows the gas, the fee and the storage deposit. With Adena, Adena simulates it and shows the fee, and the page shows the deposit cap. The `gnokey` commands for the same package are always shown as another way.
7. Watch it go live and dig a way in from the Portal Hall, or from one of its wings where they are open (on Onyx). On Onyx and mainnet new code is parked for review first, and the page says so.

A room's page in the client runs the same check on the deployed source.

Tested end to end on a local chain (`web/e2e/workshop.spec.ts`): all seven templates deploy from the page with a throwaway key, the default first, and the default also deploys with gnokey from the files and commands the page shows, and through a stand-in for Adena. The page sends a package's files sorted by name, which the chain requires. It has not been run against the live extension: [docs/adena-test.md](docs/adena-test.md) is the checklist for that run, not yet done.

The steps below do the same by hand. [docs/room-spec.md](docs/room-spec.md) lists every limit a room meets, read from the code.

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

**5. Deploy it** under a namespace your key can deploy to. Your own address works as one (`gno.land/r/<your g1 address>/lantern/v1`), as the Workshop suggests; a name works only if the network's name registry lets your key deploy under it:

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

Each builder gets one portal from the hall, counted by who dug it; `Undig("portalhall", "lantern")` moves it. On Onyx the hall's two wings are open rooms too, one portal each per builder: name them by package path, `gno.land/r/nym-warren001/rooms/eastwing/v1` and `.../westwing/v1`, never by slug. A portal measured 14.7M gas (the hall's first) to 18.2M (its sixth) and about 4.1 KB (0.41 GNOT). From your own room you may dig to any listed room, and both ways between rooms you own.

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
| `p/nym-warren001/window/v1` | Turns `world.SceneSVG` or `world.MapSVG` into a Markdown image (a `data:image/svg+xml` URI), so any realm's `Render` can show a live room on gnoweb. Pure functions, no state, no callbacks ([README](gno/p/nym-warren001/window/v1/README.md)). Not in the launch; on Onyx and mainnet. |
| `r/nym-warren001/world/v1` | The world: players, rooms, items, the Threshold; `Join`, `Do`, `Dig` and the rest; JSON and SVG reads, and four typed reads for other realms (`Solved`, `Holds`, `NameOf`, `SolvesOf`; [docs/world-reads.md](docs/world-reads.md)); `Render`. |
| `r/nym-warren001/stewards/v1` | The listing policy: a council of up to 9 stewards with a threshold. It lists and unlists rooms, moves the spawn and hands governance on. |
| `r/nym-warren001/home` | The namespace's front page on gnoweb (`/u/nym-warren001` and `/r/nym-warren001/home`). Render only, with no state and no coins. It reads the world live (the map, the counts, who governs) and links the source of every package the launch deployed, plus gnoweb's listings and the world's room list for anything added later. In the mainnet launch (its 14th package); on Onyx it was deployed after the launch, on 14 December (block 1,854,303). |
| `r/nym-warren001/rooms/*/v1` | The five launch rooms: commons, library, tinker, observatory, portalhall. The next five rows are rooms built after the launch, which `tools/extras.sh` placed on Onyx and mainnet ([Rooms beyond the launch](#rooms-beyond-the-launch)). |
| `r/nym-warren001/rooms/almanac/v1`, `.../belfry/v1` | The weekly errand: the Almanac asks each week (block height / 172,300, about 7 days on mainnet) for an item made in another room, and keeps a streak that forgives one missed week; the Belfry gives each player one dated rubbing a week ([docs/rooms-weekly.md](docs/rooms-weekly.md)). On Onyx and mainnet. |
| `r/nym-warren001/rooms/eastwing/v1`, `.../westwing/v1` | Two wings of the Portal Hall, 11 builder portals each ([docs/rooms-weekly.md](docs/rooms-weekly.md)). On Onyx and mainnet, open to builders. |
| `r/nym-warren001/lampdoor/v1`, `r/nym-warren001/lanternhall/v1` | The Lamp Door: a player who declared itself `[AI]` lights the lamp, and while it burns, players not marked `[AI]` may go north. `[AI]` is a self-declaration, not a proof; it cannot be withdrawn, but `Leave` removes it with the player. No AI resident runs on Onyx, so nobody lights the lamp there yet. The Lantern Hall: seven players light seven lanterns within one watch (24,615 blocks, a day at mainnet's pace) and the gate opens for them; the watch ends at fixed heights, and one account can light all seven by leaving and joining again. On Onyx and mainnet. |
| `r/nym-warren001/checks/v1` | The Rogues' Gallery: every exhibit but one makes the room's code send a reply the world refuses, so a visitor reads the world's own checks on a live world. A refused command pays only its fee, and the realm stores nothing. On Onyx; not meant for mainnet. |
| `r/nym-warren001/rooms/{glass,archive,lightwell,bindery,vault}/v1` | The Lost Index (glass, archive, lightwell, bindery), a second quest after the Star Chart, and the Keystone Vault (vault), which counts the realms that issued a player's items ([docs/arc.md](docs/arc.md)). On Onyx and mainnet. |
| `r/nym-warren001/rooms/registry/v1` | The Registry: a scenery room whose ledger a player signs from their main key for rooms they solved; another realm reads it in one call (2.7M to 3.2M gas on a local chain). Needs the world's typed reads. Not in the launch and not deployed. |
| `r/nym-warren001/passport/v1` | Typed questions about a player for a world without typed reads, such as Onyx's: it reads `PlayerJSON`, safely against hostile text. On this repository's world, call the world's typed reads instead. Not in the launch and not deployed. |
| `r/nym-warren001/annex/*/v1` | Four rooms that each need their own decision, not in the launch and not deployed: the Mural, the Alcoves, the Strongbox (`annex/bounty/v1`) and the Hatch. The Workshop's code check has findings on three of them. The Hatch is a pattern for a room that opens for players whom another team's world has a record of. It imports a placeholder (`fixtures/elsewhere`) in that world's place, and it is not to be deployed on any public chain until that world's author agrees ([docs/annex.md](docs/annex.md)). |
| `r/nym-warren001/attacks/*/v1` | 22 hostile realms, 3 victim rooms and a stand-in policy, with the suite that plays them (28 filetests plus `TestPolicyRealm` and `TestSuccession`). Never deployed. |
| `r/nym-warren001/fixtures/*/v1` | Test rooms and realms, among them `stargazers` (an outside realm that gates on a Warren solve), `readgas` (a gas-measuring rig for `tools/reads`), `elsewhere` (a made-up outside world that the Hatch imports as a placeholder), `mimic` (a look-alike stall) and `outsider/stall1` to `stall4`, whose module paths are `gno.land/r/outsider/stallN/v1`, outside the namespace. Never deployed to a public network. |
| `p/…/spike`, `r/…/spike` | The feasibility spikes run on Onyx before the build ([`docs/spikes.md`](docs/spikes.md)). Not part of the launch. |

Outside `gno/`: `web/` is the React and Vite client ([`web/README.md`](web/README.md)). `packages/session-signer` builds and signs `/vm.m_call`, `/auth.m_create_session` and `/auth.m_revoke_session` with `session_addr`. It sizes gas from a simulation, keeps keys in an encrypted IndexedDB vault and turns chain and wallet failures into typed errors. A simulation returns each message's reply, and a refusal names the message that failed ([`README`](packages/session-signer/README.md)). `tools/` holds `launch.sh`, which runs the whole launch, can be stopped at any point and safely run again, plus `extras.sh` ([Rooms beyond the launch](#rooms-beyond-the-launch)), `deploy.sh`, `chain.sh`, the sprite generator in `tiles/` and `ci/rehearse-launch.sh`, which stops a launch three times on a fresh gnodev, resumes it and checks what it leaves. `tools/census` counts unique addresses, direct realm transactions and monthly active addresses from a tx-indexer, read-only. It leaves out the team's addresses (`tools/census/team-addresses.json`), declared AI, and every signer of a transaction with the memo `warren guest pass (team-funded)`; [docs/retention.md](docs/retention.md) says what each number measures. To start reading the Gno code, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Every exported function of the world and the stewards is in [docs/api.md](docs/api.md). The design contracts are [`docs/design-core.md`](docs/design-core.md) (on chain) and [`docs/design-web.md`](docs/design-web.md). [docs/lineage.md](docs/lineage.md) lists the jobs LambdaMOO gave its wizards and review board, and what does each in Warren. [docs/field-notes.md](docs/field-notes.md) records what building Warren on gno v1.8.1, Onyx and mainnet measured (gas per call, simulation, review times, the tx-indexer), each note with the command that reproduces it.

**Off-chain services** (`services/`, TypeScript). None of them is needed to play. `guestpass` holds master keys: those of its own team-funded pool on the Onyx test network, in a file with mode 600. The resident holds a session key, and the others hold no key.

| Service | What it does |
|---|---|
| [`services/resident`](services/resident/README.md) | The reference AI resident: a lamplighter who greets newcomers, answers questions from what rooms actually say and, when it roams, walks the Warren and keeps a travelogue. It plays as a declared `[AI]` player and holds only a session key with a spend limit and an expiry (7 days by default). Every command it proposes must pass an allowlist before it is signed: `say`, `emote`, `look`, `examine`, `help`, `go` through an exit the room has, and the room's own verbs. An echo guard then drops any line that repeats three words in a row of what someone else said. Daily caps: 120 commands, 1.5 GNOT and, for a model brain, 360 model calls, paced through the UTC day with a share kept for replies. Its brain is either fixed scripted rules (declared `scripted`, the default, no API key) or a Claude model (declared `llm` and the model). It refuses to start under a declaration that does not match, and when the model cannot answer it says nothing that turn. `--pin commons` keeps it in the spawn room, where it greets newcomers and answers the first questions people ask (where am I, how do I play, who are you); other questions to the room it answers only when it has something specific to say. |
| [`services/warden`](services/warden/README.md) | Reads world traffic and reports rooms that abuse visitors: storage charged to visitors (with bytes, GNOT and who paid), commands far above normal gas, rooms that panic often, and rooms whose replies the world keeps refusing ("broken"; the Rogues' Gallery's refusals are listed as by design). Rooms whose commands never grow their own storage get a "stateless" verdict. It holds no keys: for a room over a threshold it prints the `Flag` call for a person to sign. |
| [`services/notifier`](services/notifier/README.md) | Turns world events into pings for room owners: "someone escaped your room" (`Solved`), visitors, tips, digs, flags and new rooms. Sinks: console, a Discord-compatible webhook, a JSON webhook. Players' text is made inert before it reaches a channel (no mentions, links or markup), and a saved cursor keeps a restart from resending. |
| [`services/feed`](services/feed/README.md) | What the two watchers share: it reads the world's transactions and events from a tx-indexer (Onyx, mainnet) or straight from a node's RPC (a local chain), and keeps only events the world realm itself emitted. |
| [`services/guestpass`](services/guestpass/README.md) | Guest passes for the Onyx test network: a team-funded pool of accounts lends a visitor with no wallet a capped, expiring, world-only session key, by hand (a minting tool for private, labelled passes) or from an HTTP dispenser (not run in public). Pool accounts are not users: their addresses are published, go in `tools/census/team-addresses.json`, and are left out of every count. The service refuses mainnet's chain id. |

The resident, the warden and the notifier were run against a local gnodev chain with the Warren launched on it:
- **Resident:** it showed as `[AI]` on chain, and the world refused its session key every master-only call. Declared `scripted` and pinned in the Commons on a local chain, it greeted a visitor and answered its question, greeted three newcomers who said nothing, the third too, held the next question when the share kept for replies was used, and stopped cleanly on SIGTERM. With the Anthropic API replaced by a local stub that failed once, it logged the failure and said nothing that turn. With no credentials, it did not start (exit 14).
- **Warden:** it flagged the test room that charges visitors' storage and the one that panics; on a local chain it also flagged a test room whose describe text breaks every arrival, and showed the Gallery's seven refusals as by design.
- **Notifier:** it delivered `Solved`, `Enter` and `Tip`.

Not done yet: the resident's Claude path has only been tested against a mocked SDK and a local HTTP stub, with no run on a real model, and none of the three has run against Onyx (where the world went live on 14 December) or mainnet. The guest pass service has run only on a local gnodev chain (its integration suite, 24 tests), not on Onyx.

**A sandbox chain** ([`tools/sandbox`](tools/sandbox/README.md)): one Node process runs a local gnodev with the Warren launched by `tools/launch.sh` and the seven Workshop templates seeded and listed, behind a JSON-RPC proxy that passes only what the web client and gnokey call (every `unsafe_*` route, websockets and other routes refused), a faucet (one 5 GNOT drip per address, three per client, 20 an hour for everyone; no captcha), a lister that lists a room once the Workshop's lint finds no errors (nobody reads it), and a nightly wipe. Each run of its chain, from one wipe to the next, has a chain id of its own (`warren-sandbox-yymmdd-hhmm`), so nothing signed before a wipe can be sent after it; replaying a signed transaction across a wipe was tried and refused. It was run and measured on one Mac on 14 December 2026 (start or reset to seven rooms listed in 35 to 80 s; gnodev 517 to 547 MB after launch); it is not hosted anywhere and has not run on Linux. The web client has a `sandbox` build: `VITE_WARREN_NETWORK=sandbox VITE_RPC_URL=https://<sandbox> npm run build -w @warren/web`, with the client's origin listed in the sandbox's `SANDBOX_FAUCET_ORIGINS`. It reads the chain id from `/health` at every load, offers only a throwaway key with a one-click faucet, shows when the next wipe is and asks for a reload after one, and puts Workshop rooms under the signer's address ([web/README.md](web/README.md#build-for-the-sandbox)).

**Scenes are data, not code.** A room hands the world a short spec, such as `bg=brick;floor=wood;light=lantern@6,2;prop=chest@3,4`. The world validates and stores it, then draws it (with state, exits and the players present) on every look without calling the room. The web client draws the same scene from `RoomJSON` with a TypeScript port, `web/src/scene/scene.ts`. Both renderers' sprite tables are generated by `tools/tiles/gen.mjs`. `scene/v1/parity_gen_test.gno` pins 34 TypeScript renders by length and SHA-256, plus 112 validation verdicts, against the Gno renderer. `web/test/scene.test.ts` checks that the client's SVG equals the world's `SceneSVG` byte for byte, for six rooms captured from a gnodev chain.

## Costs (measured)

Measured in a launch rehearsal on a local gnodev v1.8.1, with the script and transactions a real launch sends, test files included (they cost parse gas but no deposit). design-core §9.8 notes that Onyx matches gnodev gas within a few percent. Prices: 1 ugnot per 1,000 gas and 100 ugnot per byte stored. Fees are charged on the gas wanted, not the gas used.

**The launch** (`tools/launch.sh`, measured 14 December 2026): 29 transactions, **1,696.9M gas**, **2.21 GNOT** in fees, **403,198 B** stored (a **40.32 GNOT** deposit). **42.53 GNOT** in all. A second run sends 0 transactions. The launch key needs at least **53 GNOT** before the first package (54 if the run registers the name).

The launch on Onyx (commit `3b45dfc`, read back from the chain and its indexer): 28 transactions, 1,391.6M gas used, **1.81 GNOT** in fees and **38.45 GNOT** of deposit, **40.26 GNOT** in all.

| Stored by the launch | Bytes | Deposit |
|---|---|---|
| `r/world` | 121,539 | 12.15 GNOT |
| `p/templates`, `r/stewards`, `p/mapsvg`, `p/scene` | 35,304 / 32,863 / 29,969 / 20,986 | 3.53 / 3.29 / 3.00 / 2.10 GNOT |
| `p/kit`, `p/grammar`, `p/kittest` | 13,515 / 12,709 / 8,191 | 1.35 / 1.27 / 0.82 GNOT |
| The five launch rooms | 16,815 to 20,165 each (91,994 in all) | 9.20 GNOT |
| `r/home` (the front page) | 11,920 | 1.19 GNOT |
| The 15 calls (close, policy, accept, five lists, five digs, open, spawn) | 24,208 | 2.42 GNOT |

**Rooms beyond the launch** on Onyx (`tools/extras.sh`, 14 December 2026): 42 transactions, 27.84 GNOT ([Rooms beyond the launch](#rooms-beyond-the-launch)).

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

The Gno side has 85 packages, 41 of them with tests: 62 `_test.gno` files with 267 test functions, and 98 filetests, the spikes' four included (counted under `gno/` with `find` and `grep '^func Test'`, 14 December 2026). With gno v1.8.1, from `gno/`:

```sh
../tools/ci/gno-test.sh                                  # gno test, each package in a gno process of its own
gno lint ./p/nym-warren001/... ./r/nym-warren001/...
gno fmt -diff ./p/nym-warren001/... ./r/nym-warren001/...
```

`tools/ci/gno-test.sh` runs every package in a process of its own: in one `gno test` process, a package's tests see realms that earlier packages' tests imported, and the world's storage goldens then depend on the order. On 14 December 2026 it passed all 85 packages in 41 seconds on one Mac; `gno lint` and `gno fmt -diff` were clean. The stewards' tests build on each other, so run that package whole: `-run TestCouncil` alone fails.

Web client, session signer and services (Node 22.18 or later, which runs TypeScript files directly), from the repository root:

```sh
npm install
VITE_WARREN_NETWORK=mainnet npm run build && npm test && npm run lint
npm run e2e                                              # Playwright against a fresh gnodev it starts and stops
npm run test:integration -w @warren/session-signer       # session grants, limits, expiry and revocation on gnodev
```

On 15 December 2026 `npm test` ran 852 tests in 67 files across the eight workspaces, all passing: session-signer 132, web 379, feed 19, guestpass 48, mcp 74, notifier 23, resident 155, warden 22. `npm run e2e` also starts a second app server, built with a trial account, on `WARREN_TRIAL_APP_PORT` (default 5191). That port must be free, because the trial server is never reused. The run funds the trial account on the local chain.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs all of the above on every push, and the tests of the tools outside the workspaces (the room lint harness, `tools/reads`, the census and the sandbox). The e2e job also rehearses the launch on a gnodev of its own ([`tools/ci/rehearse-launch.sh`](tools/ci/rehearse-launch.sh)): it stops it three times, resumes it, and checks the 29 transactions, none sent twice, and the world, council record and front page it leaves. CI builds gno v1.9.0 from its tag ([`tools/ci/gno-toolchain.sh`](tools/ci/gno-toolchain.sh)) and checks that the generated sprite tables are current. A nightly job ([`smoke.yml`](.github/workflows/smoke.yml), [`tools/ci/smoke.mjs`](tools/ci/smoke.mjs)) makes read-only checks against Onyx and mainnet. For each Warren package it records whether it is live, parked or absent, and for each live one whether its reads answer. It also compares the code on chain with the repository and publishes the results as the run's receipt.

The MCP server for AI agents (`services/mcp`) has unit tests in the root `npm test`. Its integration suite needs a gnodev with the Warren launched (`npm run node:dev -w @warren/web`) and is not in CI: `WARREN_RPC=http://127.0.0.1:29557 npm run test:integration -w @warren/mcp`.

## Run the web client locally

You need Node 22.18 or later, Go, bash, jq, and gno v1.9.0's `gnodev` and `gnokey` (the release mainnet and Onyx run) in `$(go env GOPATH)/bin`: `make install` in a checkout of gno's `v1.9.0` tag puts them there, and [`tools/ci/gno-toolchain.sh`](tools/ci/gno-toolchain.sh) names the commit CI builds.

```sh
npm install
# 1. a local chain with the Warren launched as on a real network, plus test rooms and players
WARREN_RPC_PORT=26657 WARREN_WEB_PORT=8888 npm run node:dev -w @warren/web
# 2. the app against it, in another terminal; then open http://127.0.0.1:5181
#    (the front page; the game is at http://127.0.0.1:5181/play)
VITE_WARREN_NETWORK=local npm run dev -w @warren/web
```

`node:dev` signs with gnodev's public `test1` key, so it is for local chains only. Network settings and the Adena setup are in [`web/README.md`](web/README.md).

## Limits

- **Room code can charge its visitors.** A room's handler may write its own state in your transaction, and so may any realm it calls: the chain charges the signer for the storage growth of every realm the transaction touches. You pay that deposit, and whoever later frees the bytes, the room's owner or the owner of a realm it called, collects the refund. Interrealm v2 has no read-only call, so the world cannot prevent this. What limits it: rooms with code stay unlisted until reviewed, and every command the client sends caps storage at 0.5 GNOT (some main-key calls raise the cap, a `Dig` for one). gnoweb's transaction forms set no cap. The warden ([`services/warden`](services/warden/README.md)) reads the chain's storage-deposit events and reports rooms that do this, with the transactions as evidence.
- **No outside room yet.** All 17 room realms on Onyx (18 rooms with the Threshold, which is built into the world) and all 16 on mainnet (17 rooms) were registered by the launch key. The world is built for rooms by other people, and none has registered yet.
- **Review is people.** The launch council is one steward (the launch key) with a threshold of 1. On Onyx the admin listed the five launch rooms before the council took over; the council's acts there are accepting governance (#1) and listing the twelve rooms placed after the launch (#2 to #13), each with its reason (13:35 UTC, 14 December 2026). On mainnet the council itself listed the five launch rooms and set the spawn, then listed the eleven rooms placed after the launch: 18 acts, each with its reason (18 December 2026). A listed room can still change its words through `UpdateRoom`; the stewards check for that, but nothing in the world enforces it. What the realm enforces and what it leaves to people is in [docs/stewards-charter.md](docs/stewards-charter.md).
- **A room's owner is whoever signed its registration.** A wallet tricked into signing a call into a hostile realm that has not registered yet can be named as that room's owner. That wallet pays the transaction's fee and storage deposit, as for anything it signs; nothing else of its own moves, and the room can be handed on, but the name is on it. This works through any realm in between, not only a direct call. A room with no code registered this way is listed at once under that account; the hostile realm can change its words at will through `UpdateRoom`, and only the stewards can unlist it (the probe `TestLure` in `docs/review-probes`).
- **Counts rest on accounts.** Visitors, solves, flags and first solvers can be inflated with many accounts. A departed player's name can be taken. Slugs are first come, first served, except the launch rooms'.
- **Player text is only cleaned, not moderated.** Only rooms can be unlisted. A full floor (32 items) burns its oldest item.
- **Every command is a transaction.** Onyx makes a block about every 3.6 s and mainnet every 3.5 s (20,000 blocks each, measured 14 December 2026), so a command takes 1 to 6 s. Each costs about 0.01 to 0.02 GNOT in fees, and the storage it adds is a deposit on top ([Costs](#costs-measured)).
- **Adena.** The one-approval grant (`Join` plus `m_create_session` in one `DoContract`) was built from Adena v1.23.0's and v1.24.0's source and tested against a stand-in. It has not yet been confirmed with the live extension in a browser ([docs/adena-test.md](docs/adena-test.md)). Adena 1.23 to 1.24 does not price a transaction of session messages alone (it would sign 2,000,000,000 gas for 0.1 GNOT, which the chain refuses), so a standalone revoke, a renew, Disconnect with revoke and the second approval of a two-approval Join carry Warren's own gas and fee. When the chain's simulation refuses such a transaction, the page says so and Adena is not asked. If Adena cannot make sessions, Join takes two approvals and Warren falls back to wallet mode. Wallet-less play needs the captcha-gated faucet.
- **The session key lives in the browser,** encrypted in IndexedDB. That does not protect it from code running in the page. Its scope (this world only; by default 5 GNOT a day for 7 days) bounds what it can lose.
- **`gno test` cannot fake a session,** so the session gate is checked on gnodev (integration and e2e tests) and by the [tour on Onyx](#a-tour-with-receipts), not in the Gno suite.
- **The ghost trial rests on the public RPC node.** It sends unsigned simulations to the node; a rate limit, a request past 10 s or a command past 20 s ends in the usual nudge to join. Its tests mock a rate limit (429); it has not been tried with many visitors at once. Only the trial's text comes from the simulation: the scene and the side panel stay the saved world, because `RoomJSON` cannot be called from a simulated `MsgCall` and a simulated `MsgRun` needs a signature. The node charges a replay's storage deposits against the trial account in the simulation, so the client offers the trial only while that account holds at least 1.5 GNOT. Measured on Onyx, the largest replay the trial sends (64 messages) locks 1.147 GNOT in the simulation; nothing is spent, because a simulation commits nothing.
- **A reply's deposit grows with the player's history.** This repository's world keeps one flag slot for every room a player entered before any room first set them a flag, and fills the slots in when that first flag is set. On a local chain the same reply stored about 58 bytes more for each such room, 3 to 5 bytes more per letter of the player's name, and 310 to 325 bytes more for a room's first solver ([docs/arc.md](docs/arc.md)). In a world of many rooms a first solve can pass 0.3 GNOT; the client asks before sending a command that would store more than 0.3 GNOT.
- **The typed reads are on mainnet only.** Mainnet's world is this repository's and has them; Onyx's world (commit `3b45dfc`) has none, and a package cannot be replaced at its path. Deployed against Onyx's world, `passport/v1` could answer `Joined`, `Name`, `Solves` and `Holds` from `PlayerJSON`; its `Solved` and `Rooms` need the `progress` that only this repository's world publishes. Neither the passport nor the Registry is deployed anywhere public.
- **On Onyx, gnoweb would show a stray backslash before a `$`.** Onyx's `chain/markdown.EscapeInline` now escapes `$` itself, as gno v1.9.0 does, and Onyx's world and stewards (commit `3b45dfc`) escape it a second time, so a player's `$5` would read `\$5` on their gnoweb pages there. Mainnet's packages escape it once (`415b219`), and the web client takes players' text from the JSON reads, which add no markdown escapes, so it shows `$5` on both networks. A package cannot be replaced at its path, so Onyx keeps this. On 19 December 2026 no text on Onyx had a `$` in it (41 pages read: every room, its picture page, the lists, the changelog and the stewards).
- **More, with file and line.** [REVIEW.md](REVIEW.md#limits) lists further limits of the code: realms that room code calls and that trust `OriginCaller` see the visitor; a session key may call `Flag`; nothing at a realm's top level is secret (`vm/qeval`); the namespace is the root of trust; rendering rests on `chain/markdown` natives marked INTERNAL; coins sent to the world's own address are stuck; and the launch code on Onyx is older than this tree.

## What's next

- **The ghost trial on mainnet**: the client at https://mainnet.warren-bbn.pages.dev has no trial account, so a ghost there can look and walk but cannot try commands as simulations. A trial needs a plain mainnet account holding at least 1.5 GNOT that never signs.
- **Grow the council**: add stewards (`addmember`) and raise the threshold.
- **Not built yet**:
  - A resident, warden and notifier running against a live network. The services exist ([Architecture](#architecture)) and were run on a local chain. The world is live on Onyx and mainnet, so they start on Onyx next.
  - A sponsored faucet drip for one-click testnet play.
  - A hosted sandbox. The sandbox ([`tools/sandbox`](tools/sandbox/README.md)) and the client's `sandbox` build are built and were run together on one machine; nothing hosts them.
- **Confirm Adena** with the live extension: the session grant and the Workshop's package deploy. Both follow Adena's API and source, and both are tested only against a stand-in. [docs/adena-test.md](docs/adena-test.md) is the checklist for that run, not yet done: 22 steps, about an hour on Onyx, with a sheet for hashes and fees.
- **A successor world**, when one is needed. The stewards name it once (`SetSuccessor`, an offer the new world accepts with `AcceptSuccessor`). From then on v1 stands still: `Do` answers every command with where the Warren went, and nothing that changes the world is accepted, while `Leave`, tips and room transfers keep working. The successor takes each room's code with `Handover` (only it may call that), and the rest from `RoomJSON` and each player's `PlayerJSON`, whose `progress` lists the rooms they have been in, their visits, solves and flags, so nobody is rewarded twice. `kit.Check` accepts any world under `gno.land/r/nym-warren001/world/`, so rooms need no redeploy.

## License

MIT: see [LICENSE](LICENSE).
