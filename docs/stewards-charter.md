# Stewards charter

The stewards are the realm `gno.land/r/nym-warren001/stewards/v1`. They decide which rooms with code may run in players' transactions. This charter describes what the realm enforces and what it leaves to people. Where the two differ, the code wins: `stewards.gno` and `text.gno` for the rules, `render.gno` for the published checklist. The world's side is `SetListed`, `SetSpawn`, `SetPolicy` and `SetSuccessor` in `world/v1/build.gno`.

## Today

**There is one steward, and an act needs one approval.** The steward is `g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s`, Warren's deploy key. The realm's `init` seats whoever deploys it as the only steward, with a threshold of 1. Nobody has been added since. So every act today is one person's decision, done in the transaction that proposes it, and no second steward reads it first.

On Onyx the world offered governance to this realm, and the realm accepted at height 1,842,225 (act #1). From then on only this realm can list, unlist, set the spawn, offer governance on or name a successor. The world's admin has no say left, and the world has no way back to it. By 13:00Z on 14 December 2026 the council had done eight acts: the acceptance and seven `list` acts (#2 to #8, heights 1,855,013 to 1,855,088), all for rooms in Warren's own namespace. The live record is the realm's page: `gnokey query vm/qrender -remote https://rpc.onyx.testnets.gno.land:443 -data 'gno.land/r/nym-warren001/stewards/v1:'`.

## What needs the stewards

A room that brings code (a `describe` func or a handler) registers **unlisted**. Until it is listed, its code runs for nobody, no exit can be dug into it, and the world shows only its slug. A room with no code (scenery) is listed at once and needs no review.

The world checks every reply of a listed room on its own (limits, items, exits, scene states; see [room-spec.md](room-spec.md)), so the stewards do not check those. What the world cannot check is what the code does to the visitor's transaction. The room's code runs under its own authority, any bytes it stores are paid by the visitor's storage deposit, and Gno has no read-only cross-realm call that would stop it.

## What a steward checks before listing

These are the four checks the realm publishes on its page (`howTo` in `render.gno`), in its words:

1. **It is public and stays as read.** It is a deployed realm whose code is on chain for anyone to read, and not a private package, which its deployer could replace after the review.
2. **It does not make visitors pay.** Its describe func and handler store nothing in their own realm on a visitor's command. The visitor's storage deposit pays for every byte a room stores in the visitor's transaction, and the chain refunds a deposit to whoever frees the bytes, so a room's owner could free them and keep the money. Rooms built only from Warren's templates store nothing.
3. **It is not hostile.** It does not pose as the world or another room, flood players with text, or show what would harm them, and its title, blurb and scene are what they claim. (Its code cannot call the world while it runs: the world refuses.)
4. **Nothing its owner can change later.** No exported function changes what its handler or describe func does (a switch that starts storing, or other text), and nothing it would show through `world.UpdateRoom`, which its owner may call at any time, is something you would refuse.

The `reason` of a `list` act records what was checked. It is 1 to 200 bytes, must contain a letter or digit, and is kept with the act. The same review applies to unlisting a listed room that turns out otherwise. Players in an unlisted room are sent to the spawn the next time they act. The spawn room cannot be unlisted until another room is the spawn.

## How a room gets reviewed

1. The builder deploys the realm. Its `init` calls `world.RegisterRoom`, and the room appears in the world's changelog, "to be listed once whoever governs listing has read its code".
2. A steward reads the code (the `$source` link on gnoweb) and, if it passes, calls `Propose("list", <path or slug>, <reason>)`. That counts as the proposer's approval.
3. When the approvals reach the threshold, the act runs in the transaction of the approval that reached it. Today that is the `Propose` itself. If the world refuses the act, the whole transaction aborts and the proposal stays as it was.

The realm has no "refuse" act. A room that does not pass is simply not proposed, and stays unlisted.

## How fast the stewards answer

**The realm sets no deadline for a review, and this charter promises none.** The only clock in the code is a proposal's lifetime: an open proposal expires 168,000 blocks after it is made (about a week at Onyx's 3.6 s a block) and must be proposed again. With a threshold of 1 no proposal is ever left open, so the lifetime does not apply today. At 13:01Z on 14 December 2026 the world on Onyx held 15 rooms (the Threshold and 14 room realms), all owned by the deploy key, two of them unlisted and waiting. No room from outside Warren's team had registered, so there is no measured answer time yet (`world.RoomsJSON(1)` through `vm/qeval`).

## How a builder appeals

**The realm has no request or appeal function.** Nothing on chain asks the stewards to look at a room or to reconsider; a builder reaches them off chain. What the code does allow:

- **Ask again.** A room that was not listed is not marked refused. Any steward can propose `list` for it at any time.
- **Change and resubmit.** A deployed realm's code cannot change, and a realm can register only once. To fix the code, deploy it at a new path (for example `.../v2`) and register that. `UpdateRoom` changes only the title, blurb, scene and verbs.
- **More than one reader.** Once the council has more stewards and a threshold above 1, a `list` needs that many stewards to approve, and any one of them can propose it.

Players report listed rooms with `world.Flag(room, reason)`, once per account per room. Reports are public through `world.FlagsJSON` and the room's count in `RoomJSON`, for the stewards to read. Flagging is a report, not an appeal, and changes nothing by itself.

## How a steward is added, and the council's other rules

All from `stewards.gno`:

- **Who can act.** Every entry point (`Propose`, `Approve`, `Cancel`) must be a direct call from a wallet, with no coins attached, signed with the steward's main key (not a session key), by a current steward.
- **Adding a steward.** A steward proposes `addmember` with the new steward's address, written as a valid lower-case address. The act runs when the approvals reach the threshold. The address must not already be a steward. The council holds at most 9 stewards.
- **Removing a steward.** `removemember` names a current steward. It is refused if fewer stewards than the threshold would remain ("lower it first"). A removed steward's approvals are withdrawn from every open proposal, and their own open proposals are cancelled.
- **The threshold.** `threshold` takes one digit from 1 to the number of stewards. The threshold can never exceed the council, so the council can always act.
- **Proposals.** Kinds: `list`, `unlist`, `spawn` (a room by path or slug), `successor` (a world under `gno.land/r/nym-warren001/world/`, or none to withdraw an offer), `policy` (another realm under `gno.land/r/`, or none to withdraw), `accept` (no target), `addmember`, `removemember`, `threshold`. A proposal with the same kind and target as an open one is refused ("approve it instead"). Each steward may have 4 proposals open, and the council 36. Only the proposer can cancel a proposal. Approving twice is refused, unless the threshold was lowered since, in which case the second approval executes the act.
- **The record.** Every step emits a chain event (`Proposed`, `Approved`, `Executed`, `Cancelled`, `Expired`). The page keeps the last 32 executed acts, each with its height, kind, target, approvers and reason.
- **Handing on.** The council can offer governance to another realm (`policy`) or the world's place to a successor world (`successor`). Each takes effect only when the named realm accepts, and neither can be undone by this realm afterwards.

Growing the council (`addmember`, then `threshold`) is listed under "What's next" in the README. It has not been done.
