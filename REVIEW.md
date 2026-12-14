# Reviewing Warren

This file is for someone reviewing the Gno code. It answers what gnoweb's
"Review the code" button sends a reviewer to: an upstream audit harness and an
11-case checklist. It ends with what the code does not protect.

Line numbers are for `gno/` as it stands in this repository, which is the code
that goes to mainnet. Onyx runs the earlier commit `3b45dfc` (README, "Launch
transactions"), so the line numbers on Onyx's `$source` pages differ.

Upstream versions used here:

- gno `v1.8.1` (commit `296f29a`), the toolchain the chain and our tests run;
- gno `master` at `9956370` (14 December 2026), which the button links to.

## What the button asks for

- On a package's `$source` view, gnoweb v1.8.1 offers "Review the code"
  (`gno.land/pkg/gnoweb/components/ai_links.go:108-109`). Its prompt asks for a
  review "following the rules at"
  `https://github.com/gnolang/gno/blob/master/AGENTS.md#gno-security-semantics`
  (`ai_links.go:15`). The comment above that line reads: "The current Gno
  security rules; the docs checklist still predates them."
- That section of `AGENTS.md` (master, lines 126-141) sends the reviewer to the
  checklist `docs/resources/gno-ai-contract-review.md` ("11 cases", line 129)
  and to the harness `misc/audit-pattern-harness` (line 139). It says the
  harness matches text, not an AST, so it reports false positives and false
  negatives (line 141).
- The checklist changed between the two versions. In v1.8.1, case 1 and the
  first checklist item ask every mutator to call `cur.IsCurrent()`. On master,
  case 1 says that check is always true on a crossing function's own `cur` and
  proves nothing. v1.8.1's own `AGENTS.md` (line 109) already says to write no
  such guard. The harness rule `current_guard` changed the same way (below).

## The harness on our code

### What was run

The harness's own command, `cmd/auditpattern`, unmodified, with one record per
rule. Each record lists 14 packages as fixtures, each wanting 0 hits: the 13
launch packages (6 under `p/`, `world/v1`, `stewards/v1` and the five rooms)
and `p/nym-warren001/worldgas/v1`, which is test-only. The harness also runs
`gno test` in every fixture: all 140 runs passed, with both versions. The
master run was made twice, with the same hits.

### Results

| Rule | master `9956370` | v1.8.1 |
|---|---|---|
| `render_markdown_escape` | 8 | 8 |
| `payment_user_call` | 1 | 1 |
| `origin_caller_auth` | 1 | 1 |
| `current_guard` | 0 | 15 |
| `callback_param` | 0 (4 in test helpers) | 0 (4 in test helpers) |
| `interface_realm_param`, `exported_pointer_leak`, `render_map_iteration`, `unsafe_previous_realm`, `pkg_mutable_pointer` | 0 | 0 |
| **Hits outside tests** | **10** | **25** |

With master, all 10 hits outside tests are in `r/nym-warren001/world/v1`.
`stewards/v1`, the five rooms and the `p/` packages have none. The four test
hits are the helpers `panics` and `try`, which take a `func()`
(`templates/v1/sim_test.gno:230`, `world/v1/world_test.gno:29`,
`stewards/v1/stewards_test.gno:50`, `stewards/v1/filetests/z_page_filetest.gno:19`).

### How to run it again

From this repository's root, with Go, `jq` and gno v1.8.1 in
`$(go env GOPATH)/bin`. The loops list their words literally, so the snippet
runs the same in bash and zsh. It took five to six minutes here; the exit
status is 1 because every fixture wants 0 hits.

```sh
W=$PWD
T=$(mktemp -d)
git clone --quiet --depth 1 https://github.com/gnolang/gno "$T/gno"   # add --branch v1.8.1 for the tag
for rule in current_guard render_markdown_escape payment_user_call origin_caller_auth callback_param \
    interface_realm_param exported_pointer_leak render_map_iteration unsafe_previous_realm pkg_mutable_pointer; do
  { printf 'id: %s\ntitle: %s on Warren\nrule: %s\nfixtures:\n' "$rule" "$rule" "$rule"
    for p in p/nym-warren001/kit/v1 p/nym-warren001/grammar/v1 p/nym-warren001/scene/v1 \
        p/nym-warren001/templates/v1 p/nym-warren001/mapsvg/v1 p/nym-warren001/kittest/v1 \
        p/nym-warren001/worldgas/v1 r/nym-warren001/world/v1 r/nym-warren001/stewards/v1 \
        r/nym-warren001/rooms/commons/v1 r/nym-warren001/rooms/library/v1 r/nym-warren001/rooms/tinker/v1 \
        r/nym-warren001/rooms/observatory/v1 r/nym-warren001/rooms/portalhall/v1; do
      printf '  - name: %s\n    path: %s\n    want_gno_test: pass\n    want_pattern_hits: 0\n' "$p" "$W/gno/$p"
    done
  } > "$T/$rule.yaml"
done
(cd "$T/gno/misc/audit-pattern-harness" &&
  go run ./cmd/auditpattern -gno-bin "$(go env GOPATH)/bin/gno" -timeout 30m -format json "$T"/*.yaml > "$T/report.json")
jq -r '.[] | .rule as $r | .fixtures[] | .name as $n | (.pattern_hits // [])[] | "\($r)  \($n)/\(.file):\(.line)"' "$T/report.json"
jq '[.[].fixtures[] | select(.gno_test_ok | not)] | length' "$T/report.json"   # gno test failures: 0
```

### Every hit, and the answer

**`render.gno:64`** `return markdown.PercentEncodeURL(path)` (`render_markdown_escape`).
`path` here is the parameter of the closure `webPath`, a package path (a room's,
the policy's or the successor's), not Render's argument. It is percent-encoded
for a link destination. Not a problem. Pinned by `TestRenderPages`
(`world/v1/render_pages_test.gno:95`), which renders a room registered with a
hostile title and blurb and checks every page for raw markup.

**`render.gno:149`** `return esc(path)` (`render_markdown_escape`). `roomLink`
prints a room path that has no room, through `esc`. The rule wants the word
"escape" on the line; the helper is called `esc`. Not a problem. Pinned by
`TestEsc` (`world/v1/render_test.gno:13`).

**`render.gno:234, 442, 537, 611, 677`** `return notFound(path)`
(`render_markdown_escape`). `notFound` (`render.gno:218-230`) cuts the path to
64 bytes on a rune boundary and prints it through `esc`. At line 234 `path` is
Render's argument when it is over 256 bytes; at the other four it is the mux
request path of an unknown room or player. Not a problem. Pinned by
`TestRenderPages` (the clipped echo, `render_pages_test.gno:196-197`) and
`TestRenderFuzz` (`render_pages_test.gno:204`), which renders 57 hostile
paths (`<script>`, `\n# injected`, bidi overrides, a 5,000-byte path) and 200
combinations of hostile pieces, and fails on any panic, raw markup or
forbidden rune.

**`render.gno:886`** `return rt.Render(path)` (`render_markdown_escape`). The
path goes to `p/nt/mux`'s router. Every handler looks its argument up and
prints only stored, escaped text, or calls `notFound`. Pinned by
`TestRenderFuzz`.

**`build.gno:528`** `sent := unsafe.OriginSend()` in `Tip` (`payment_user_call`).
The rule wants `.IsUserCall()` earlier in the same function. `Tip` calls
`wd.user(cur, true, true)` first (`build.gno:526`), and `user` refuses anything
but a direct wallet call, `cur.Previous().IsUserCall()` (`world.gno:347`),
before it reads anything else. This is the pattern upstream's
`docs/resources/effective-gno.md` prescribes ("Verifying inbound Coin
payments", line 837; the fix at lines 875-897), including its advice to test
the bypass with `testing.NewCodeRealm()`. Not a problem. Pinned by `TestTips`
(`world/v1/owner_test.gno:106`, "code tips" refused with "call directly from a
wallet") and `attack_puppet_filetest.gno` ("Tip: warren: call directly from a
wallet").

**`build.gno:84`** `if o := unsafe.OriginCaller(); o != "" && spec.Owner != o`
in `RegisterRoom` (`origin_caller_auth`). A room registers from its own realm,
so `cur.Previous()` is the room, not a person. The world believes the owner a
room names only if it is the account that signed the transaction. This keeps a
realm from registering a room in a stranger's name without that stranger's
signature (`attack_framed_filetest.gno`, "mallory signs: ... refused";
`TestRegisterRoom`, "framed owner", `world/v1/world_test.gno:110`). It is also
`tx.origin`: a wallet that signs any transaction that reaches a hostile realm
can be named that realm's owner. That is a real limit, stated under Limits
below. The same filetest pins it: "carol signs: ok".

**`current_guard`, v1.8.1 only: 15 hits.** `cur.Previous()` read without
`cur.IsCurrent()` at `build.gno:63, 204, 631, 688, 706, 839`,
`world.gno:215, 346`, `stewards.gno:82, 174`, and the rooms' `owner(cur)`
helpers (`commons.gno:78`, `library.gno:102`, `tinker.gno:78`,
`observatory.gno:81`, `portalhall.gno:72`). Each `cur` is the first parameter
of a crossing function or method, entered with the caller's own `cur`. v1.8.1's
`AGENTS.md` (line 109) and master's checklist (case 1) say a guard there is
always true; master's harness exempts them and reports 0. Not a problem.

## The 11 checks

Each answer is for `world/v1` (W) and `stewards/v1` (S). The case texts are
master's.

### 1. Caller identity

- W: every entry point takes the caller from `cur.Previous()`: players and
  builders through `user` (`world.gno:345-362`), governance through `govern`
  (`build.gno:838-853`), the code-only calls in `RegisterRoom` (63-75),
  `UpdateRoom` (204-208), `AcceptPolicy` (631-633), `AcceptSuccessor` (688-690)
  and `Handover` (706-708). No address parameter is used as identity
  (`TransferRoom`'s `to` and `DeclareResident`'s `sessionKey` are targets).
- Secondary realm values: none in either realm. The one in the code is in
  `kit.Check(ctx, rlm realm)`, which calls `rlm.IsCurrent()` first
  (`p/nym-warren001/kit/v1/kit.gno:131-134`).
- Realm values handed out: the world calls room code with `cross(cur)`
  (`world.gno:1296`, `1519`), so the room runs as itself and sees the world only
  as `cur.Previous()`. The probe in `docs/review-probes` (Probes, below) shows
  that a room can mint no banker and no sub-identity from that value.
- S: `steward` (`stewards.gno:173-188`) takes the caller from `cur.Previous()`
  and checks membership.
- Pinned by: `attack_puppet_filetest.gno` (every entry point refuses a realm),
  `attack_reenter_filetest.gno`, `attack_deputy_filetest.gno` (`kit.Check`),
  `TestJoin` (`world/v1/world_test.gno:88`), `stewards/v1/filetests/z_page_filetest.gno`
  ("from a realm: stewards: call directly from a wallet"), and the probe
  `z_borrowed_filetest.gno`.

### 2. Payment guards use `IsUserCall()`

- W: `user` requires `IsUserCall()` (`world.gno:347`) before it reads
  `OriginSend` (353); `Tip` goes through it (`build.gno:526`); `govern` uses
  `IsUserCall()` for the admin (`build.gno:841`). No `IsUser()` anywhere.
- S: `steward` requires `IsUserCall()` (`stewards.gno:175`) before it reads
  `OriginSend` (178).
- Pinned by: `TestTips` (`world/v1/owner_test.gno:106`),
  `attack_puppet_filetest.gno`, `TestListing`
  (`stewards/v1/stewards_test.gno:185`, coins refused at lines 195-197).

### 3. No exported pointers to mutable state

- W: no exported variables. Exported functions return `string`, `address`,
  `int`, or, for `Handover`, the room's stored `DescribeFn` and `VerbFn`.
  `Handover` answers only the successor world that accepted
  (`build.gno:702-712`).
- S: no exported variables; `Propose` returns an `int`.
- Pinned by: `TestSuccession` (`attacks/suite/v1/suite_test.gno:130`) for
  `Handover`; harness `exported_pointer_leak`: 0.

### 4. Caller-supplied callbacks

This is the core of the design, so a reviewer will raise it.

- W: `RegisterRoom` stores a room's `describe` and `handle`
  (`build.gno:56`, `100-101`). The world calls them as
  `r.describe(cross(cur), ...)` and `r.handle(cross(cur), ...)`
  (`world.gno:1296`, `1519`). Their types, `DescribeFn` and `VerbFn`
  (`build.gno:20`, `24`), are declared in the world and take `cur realm` first,
  so every value of them is a crossing function and runs as the realm that
  declared it. A `/p/` package cannot declare one: the VM refuses a `/p/`
  function, closure or method with that signature at preprocess (probes
  `pfunc`, `pclosure`, `pmethod`). That closes the gap case 4 describes.
- While room code runs, `locked` is set (`world.gno:1295-1297`, `1518-1520`).
  Every user entry point refuses because the call is not from a wallet; every
  code-only one checks `locked`. The reply is checked by `kit.Validate` against
  the world's own records (`world.gno:1525`) and applied as copies.
- `locked` is set and cleared without `defer`. A panic in room code aborts the
  whole transaction, so nothing of it is committed. Only `gno test`'s `revive`
  can leave it set, and `user` clears a stale lock (`world.gno:328-331`,
  `350-352`). The comment there speaks of a "deferred unlock"; the code has no
  `defer`, and the comment is out of date.
- The harness's `callback_param` rule does not flag `RegisterRoom` (the
  parameters have named types); it flags only test helpers.
- S: no callbacks.
- Pinned by: `attack_reenter_filetest.gno`, `attack_hoard_filetest.gno`,
  `attack_deputy_filetest.gno` (a room registering another room's handler),
  `attack_spam_filetest.gno`, `attack_teleport_filetest.gno`,
  `attack_steal_filetest.gno`, `attack_trap_filetest.gno`, and the `/p/` probes.

### 5. Interface parameters

- W and S: no exported function takes an interface. `kit.Spec`, the one struct
  parameter, has plain fields (`kit.gno:75-81`).
- Pinned by: harness `interface_realm_param`: 0.

### 6. No stored realm values

- W and S: no `realm` in a package variable or a struct field.
- One closure captures `cur`: `ask` in `dispatch` (`world.gno:833-839`). It is
  a local closure, called within `dispatch` and never stored. The checklist
  names closure captures, so this is a literal match; the VM refuses to persist
  a realm value in any case (upstream security guide §5.7, per `AGENTS.md`
  line 139).
- Pinned by: no test of ours; read those seven lines.

### 7. `/p/` types with callback iterators

- W: the `/p/` types held are three `avl.Tree`s (`rooms`, `slugs`, `cells`,
  `world.gno:195-197`) and a `seqid.ID` (`world.gno:206`). All are unexported
  and never returned.
- S: holds none.
- Pinned by: harness `pkg_mutable_pointer`: 0.

### 8. `/p/` types with mutation methods returned as pointers

- W and S: no exported function or field exposes an `*avl.Tree` or any
  pointer. The `kit` types (`kit.gno:59-118`) have no pointer fields. The
  slices in a `kit.Ctx` are fresh copies (`newCtx`, `world.gno:1473-1504`), and
  the VM refuses a room's writes to them.
- Pinned by: `attack_hoard_filetest.gno` ("scribble: cannot directly modify
  readonly tainted object").

### 9. `chain/runtime/unsafe` beside `cur realm`

This check is flagged, and the flag stands: both realms import it.

- Imports: `world.gno:17`, `build.gno:8`, `stewards.gno:31`. No
  `PreviousRealm` or `CurrentRealm` anywhere (harness `unsafe_previous_realm`:
  0).
- Uses: `OriginSend` three times, each after `IsUserCall()`: to refuse coins
  on every call but `Tip` (`world.gno:353`, `stewards.gno:178`; coins sent
  there would be stuck at the realm's address), and to read a tip
  (`build.gno:528`). `OriginCaller` once, for a room's owner (`build.gno:84`).
- Why: in v1.8.1 and on master, `OriginSend` and `OriginCaller` exist only in
  `chain/runtime/unsafe` (`gnovm/stdlibs/chain/runtime/unsafe/unsafe.gno:51`,
  `64`). `AGENTS.md` speaks of `banker.OriginSend()` (line 134), which neither
  version has. effective-gno.md calls the `OriginSend` check with an
  `IsUserCall` guard "the only pattern available" for a payment (lines 915-916).
- `AGENTS.md` says to delete such an import (line 133). We did not, for the
  reasons above. The `OriginCaller` use is a limit (below).

### 10. Render sanitizing

- W: everything a player or room wrote goes through `escape` (`render.gno:986`):
  `esc` for markdown, `attr` for gnoweb tag attributes. Room prose (blurbs, the
  room log) is also wrapped in `foreign.ForeignWithLabel` (`render.gno:295`,
  `464`). Images are percent-encoded `data:` URIs (`svgURI`, `render.gno:1103`).
  The unknown-path echo is clipped and escaped (hits above). Render never calls
  room code.
- `escape` does what `sanitize.InlineText` does (strip bidi and zero-width
  characters, turn line breaks into spaces, `EscapeInline`) and also escapes
  `$`, `@` and `|`. It is built on `chain/markdown` natives rather than on
  `p/nt/markdown/sanitize/v0`, which `AGENTS.md` names; the code gives gas as
  the reason (`render.gno:969-974`). Three of those natives are marked INTERNAL
  in the stdlib (a limit, below).
- S: `Render` ignores its path (`stewards/v1/render.gno:18`); a steward's
  reason goes through its own `esc` (`stewards/v1/text.gno:127`).
- Pinned by: `TestEsc`, `TestAttr`, `TestSvgURI`
  (`world/v1/render_test.gno:13`, `48`, `79`), `TestRenderPages`,
  `TestRenderFuzz`, `attack_inject_filetest.gno`, `attack_echo_filetest.gno`,
  and for S `TestListing` (`stewards_test.gno:294-297`).

### 11. `GetCoins` to read one balance

- W: no `GetCoins` in realm code. `ClaimTips` reads one denomination,
  `GetCoin(sub.Address(), "ugnot")` (`build.gno:557`), with a constant denom.
- S: no banker.
- Pinned by: `TestTips` (other denominations stay in the jar),
  `attack_dust_filetest.gno`, `attack_claim_filetest.gno`.

## Probes

`docs/review-probes/` holds four packages that are not part of the suite and
never deployed. Run them in a copy of the workspace:

```sh
T=$(mktemp -d) && cp -R gno "$T/" && cp -R docs/review-probes/* "$T/gno/" && cd "$T/gno"
gno test ./r/nym-warren001/probes/...         # ok: z_borrowed_filetest.gno
gno lint ./p/nym-warren001/probes/pfunc/v1/    # refused: "crossing function (realm first argument) declared in non-realm package"
gno lint ./p/nym-warren001/probes/pclosure/v1/ # refused: "crossing function literal ... declared in non-realm package"
gno lint ./p/nym-warren001/probes/pmethod/v1/  # refused, as pfunc
```

- `r/.../probes/borrowed/v1` is a room whose handler tries to spend with the
  world's realm value. Its filetest pins each refusal: "banker can only be
  instantiated for the current realm"; "Sub: receiver is not the live cur";
  "can only send coins from realm that created banker". The world's 5 ugnot
  and the jar's 1,000,000 ugnot are unchanged after.
- `p/.../probes/{pfunc,pclosure,pmethod}/v1` each declare a room handler's
  signature in a `/p/` package, as a function, a closure and a method.

## Limits

What the code does not protect. Each item was checked in the code.

- **A room's owner is whoever signed the transaction that registered it.**
  `RegisterRoom` compares the owner a room names with
  `unsafe.OriginCaller()` (`build.gno:84`). A hostile realm that has not
  registered yet can expose any function that calls `RegisterRoom` and names
  the signer, which it can read with `unsafe.OriginCaller()` itself. A wallet
  tricked into signing a call that reaches that function becomes the owner of
  the room (the filetest covers a direct call; a call through other code was
  not tried). A room with no code is listed at once (`build.gno:91`), so it
  shows at once in the rooms directory, the changelog and its ghost page as "A
  room by" that account. The realm can change the room's title, blurb and scene
  whenever it likes with `UpdateRoom` (`build.gno:197-218`). Only the owner can
  hand the room on (`TransferRoom`), and only governance can unlist it. The
  wallet pays that transaction's fee and storage deposit, and loses any coins
  it attached; the world moves nothing else of its.
  Pinned by `attack_framed_filetest.gno` ("carol signs: ok"). Making ownership
  an offer the named account accepts, as `TransferRoom` and `AcceptRoom` do,
  would close this; the code is frozen, so it was not done. The check is
  skipped when the origin is empty, which the comment says happens only without
  a transaction, as under `gno test`; genesis loading was not checked.
- **A room with no code is listed without review.** Any realm can register one
  with any title, blurb and scene that pass the world's cleaning
  (`build.gno:91`), and change them later (`UpdateRoom`). Unlisting by the
  stewards is the remedy. Pinned by `TestGovernPolicy`
  (`world/v1/govern_test.gno:225-233`).
- **A listed room can charge its visitors for storage.** A room's code runs in
  the visitor's transaction under the room's authority, and the visitor's
  deposit pays for whatever it writes to its own realm. The chain refunds a
  deposit to whoever signs the transaction that frees the bytes (gno v1.8.1
  `gno.land/pkg/sdk/vm/keeper.go:2592`; ugnot is not a restricted denomination
  on Onyx or mainnet, queried 14 December 2026), so the room's owner can
  collect it. Interrealm v2 has no read-only call, so the world cannot prevent
  this. Review before listing is the only gate, and a room can carry a switch
  that its owner flips after listing (the stewards' page tells reviewers to
  look for one, `stewards/v1/render.gno:140-141`).
  - The web client caps every command at 0.5 GNOT
    (`packages/session-signer/src/gas.ts:6-7`, applied at line 50).
  - gnoweb v1.8.1's source sets no deposit cap anywhere: its gnokey command line
    (`components/ui/command.html:12-13`) has no `-max-deposit`. gnokey's
    `-max-deposit` defaults to empty (`gno.land/pkg/keyscli/call.go:53-55`).
    Other clients were not checked.
  - Without a cap, the chain uses its `default_deposit` parameter
    (`keeper.go:2486`): 100 GNOT on Onyx and on mainnet (queried 14 December
    2026). What a room can store in one command is also bounded by the gas the
    visitor signs for; that bound was not measured.
  - Pinned by `attack_leech_filetest.gno` (the cost) and `TestPolicyRealm`
    (`attacks/suite/v1/suite_test.gno:53`; a room with code waits unlisted).
- **A room's code also sets the gas of commands in it.** The world does not
  bound the gas a room's handler or describe func uses; the visitor pays the
  fee for it. `attack_trap_filetest.gno` shows a room that panics on
  everything; `home` still works because it never calls room code.
- **The council is one steward with a threshold of one.** `init` makes the
  publisher the only steward, threshold 1 (`stewards.gno:82-83`). On Onyx the
  council has 1 member and a threshold of 1, and that member is the world's
  admin (read-only `vm/qeval`, 14 December 2026). That one key can list any
  room, unlist any room but the spawn, move the spawn, offer the succession,
  hand governance to another realm for good, and change the council
  (`stewards.gno:265-305`). If it is lost, no steward can be added.
- **The namespace is the root of trust.** Rooms answer any caller under
  `gno.land/r/nym-warren001/world/` (`kit.gno:21`, `136-138`). Whoever can
  deploy in `nym-warren001` can deploy such a realm. It gets a room's handler
  only through `Handover`, after governance names it successor and it accepts
  (`build.gno:702-712`), or from a room that exports its handler. On Onyx the
  name belongs to the same key as the admin and the steward
  (`gno.land/r/sys/users.ResolveName`).
- **A session key may call `Flag`.** `Flag` takes the gate with `master`
  false (`build.gno:742`; its comment, line 733, says so), as `Do` does
  (`world.gno:757`). Whoever holds a player's session key can flag each room
  once in that player's name, and play commands in rooms with code, which can
  charge storage up to the deposit cap of each command it sends. Whether the
  session's spend limit covers storage deposits was not checked. No Gno test
  pins this: `gno test` cannot sign with a session key.
- **Nothing at a realm's top level is secret.** `vm/qeval` parses any
  expression and evaluates it in the package, with no check for exported names
  (gno v1.8.1 `keeper.go:2047`, `2057`). On Onyx, read-only queries of
  `world/v1.admin`, `world/v1.locked`, `world/v1.slugOf("gno.land/r/someone/commons/v1")`
  (an unexported function: `"commons-2"`) and `stewards/v1.threshold` all
  answer. `qeval` runs on a store that is thrown away, so it changes nothing.
  Neither realm keeps a secret; a room author should not try to either.
- **The world imports `chain/runtime/unsafe` and `chain/banker`, for the tip
  jar.** `Tip` must know what was sent with the call, and only
  `unsafe.OriginSend` says (check 9). The banker moves a tip into the room's
  jar (`build.gno:533`) and pays the jar out to the owner (`build.gno:556-561`).
  The same import carries `OriginCaller`, the first limit above.
- **Rendering rests on natives marked INTERNAL.** `escape`, `svgURI`,
  `kit.Clean`, `kit.IsWord` and the stewards' `esc` call `chain/markdown`'s
  `EscapeInline`, `PercentEncodeURL` and `MatchCharsetN`, which the stdlib marks
  INTERNAL and points to the `sanitize` package's helpers instead
  (`gnovm/stdlibs/chain/markdown/markdown.gno:37`, `73`, `85`). If a chain
  upgrade changes them, the pages change with them, and a package cannot be
  replaced at its path.
- **Coins sent to the world's own address are stuck.** Nothing pays out the
  world's address (`world.gno:339-342`); every call but `Tip` refuses coins,
  but a plain bank transfer cannot be refused. Coins of other denominations in
  a tip jar stay there (`build.gno:541-546`, `TestTips`).
- **The code on Onyx is older.** A reviewer who presses the button on Onyx
  reviews commit `3b45dfc`, not this tree.
- The README's Limits section (`README.md:502-513`) also covers what is not in
  this code: counts rest on accounts, player text is cleaned but not moderated,
  the session key lives in the browser, and the one-approval Adena grant has not
  been tried with the live extension.

Not done for this file: no review through the button itself (it sends the code
to an outside service); no fuzzing of Render beyond `TestRenderFuzz`; the
harness was run on the launch packages and `worldgas`, not on `attacks/`,
`fixtures/` or the spikes.

## Counts

From `gno/`:

| What | Count | Command |
|---|---|---|
| Packages under `attacks/` | 27 | `ls -d r/nym-warren001/attacks/*/ \| wc -l` |
| Hostile realms (20 rooms, 2 other realms) | 22 | `grep -l -E '^// Package [a-z]+ is a hostile (room\|realm)' r/nym-warren001/attacks/*/v1/*.gno \| wc -l` |
| Victim rooms (`careless`, `naive`, `vault`) | 3 | `grep -l -E '^// Package [a-z]+ is a victim room' r/nym-warren001/attacks/*/v1/*.gno \| wc -l` |
| Stand-in policy (`attacks/stewards`) | 1 | `grep -l -E '^// Package [a-z]+ is a stand-in policy' r/nym-warren001/attacks/*/v1/*.gno \| wc -l` |
| The suite (`attacks/suite`) | 1 | 27 − 22 − 3 − 1 |
| Attack filetests | 28 | `ls r/nym-warren001/attacks/suite/v1/filetests/*_filetest.gno \| wc -l` |
| Attack suite test functions (`TestPolicyRealm`, `TestSuccession`) | 2 | `grep -c '^func Test' r/nym-warren001/attacks/suite/v1/suite_test.gno` |
| Test functions, whole tree | 199 | `find . -name '*_test.gno' -exec grep -h '^func Test' {} + \| wc -l` |
| Filetests, whole tree (4 in the spike) | 66 | `find . -name '*_filetest.gno' \| wc -l` |
| Test files (32 `_test.gno` and 66 filetests) | 98 | `find . -name '*_test.gno' -o -name '*_filetest.gno' \| wc -l` |

Every package under `attacks/` is imported by the suite or by another attack
package.
