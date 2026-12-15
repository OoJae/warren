# Reviewing Warren

This file is for someone reviewing the Gno code. It answers what gnoweb's
"Review the code" button sends a reviewer to: an upstream audit harness and an
11-case checklist. It ends with what the code does not protect, and with
counts anyone can redo.

Line numbers are for `gno/` as it stands in this repository, which is the code
that goes to mainnet. Onyx runs the earlier commit `3b45dfc` (README, "Launch
transactions"), so the line numbers on Onyx's `$source` pages differ: on Onyx
the `OriginCaller` check is at `build.gno:76`, not 84 (read with
`gnokey query vm/qfile`, 14 December 2026).

Upstream versions used here:

- gno `v1.8.1` (commit `296f29a`), the toolchain our tests and CI use
  (`tools/ci/gno-toolchain.sh:24`). Which version Onyx and mainnet run was
  not checked: their RPC `/status` reports only `v1.0.0-rc.0`;
- gno `master` at `9956370` (committed 14 December 2026), which the button
  links to. `git ls-remote` still gave that commit when this file was written,
  and the snippet below fetches that commit, not master as it is later.

## What the button asks for

- gnoweb v1.8.1 offers "Review the code" on a realm's `$source` view and on a
  pure package's page (`gno.land/pkg/gnoweb/components/ai_links.go:104-109`).
  Its prompt asks for a review "following the rules at"
  `https://github.com/gnolang/gno/blob/master/AGENTS.md#gno-security-semantics`
  (`ai_links.go:15`). The comment above that line reads: "The current Gno
  security rules; the docs checklist still predates them." The file is the
  same on master.
- That section of `AGENTS.md` (master, lines 126-141) sends the reviewer to the
  checklist `docs/resources/gno-ai-contract-review.md` ("11 cases", line 129),
  to `docs/resources/gno-security-guide.md` and to the harness
  `misc/audit-pattern-harness` (line 139). It says the harness matches text,
  not an AST, so it reports false positives and false negatives (line 141).
- The checklist changed between the two versions. In v1.8.1, case 1 and the
  first checklist item ask every mutator to call `cur.IsCurrent()`
  (`gno-ai-contract-review.md:20`, `238`). On master, case 1 says that check
  is always true on a crossing function's own `cur` and proves nothing
  (lines 25-30). v1.8.1's own `AGENTS.md` (line 109) already says to write no
  such guard. The harness rule `current_guard` changed the same way (below).

## The harness on our code

### What was run

The harness's own command, `cmd/auditpattern`, unmodified, with one record per
rule. Each record lists 14 packages as fixtures, each wanting 0 hits: the 13
packages of the Onyx launch (6 under `p/`, `world/v1`, `stewards/v1` and the
five rooms) and `p/nym-warren001/worldgas/v1`, which is test-only. The launch
now has a 14th package, the front page `r/nym-warren001/home` (29
transactions in all); it was not among the fixtures of this run. The harness also runs
`gno test` in every fixture. Both versions were run on 14 December 2026 on this
tree, last with the snippet below as written: master in bash, v1.8.1 in zsh,
each with its own `GNOHOME` (a copy of the module cache), because other gno
processes were running on the machine. 140 fixture runs each, every `gno
test` passed, none timed out, and the hits below are the whole output.
The world's four typed reads (`Solved`, `Holds`, `NameOf` and `SolvesOf`,
`reads.gno:284-338`) were added after this run and were not run through the
harness.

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
(`p/nym-warren001/templates/v1/sim_test.gno:230`,
`r/nym-warren001/world/v1/world_test.gno:29`,
`r/nym-warren001/stewards/v1/stewards_test.gno:50`,
`r/nym-warren001/stewards/v1/filetests/z_page_filetest.gno:19`).

### How to run it again

From this repository's root, with Go, `jq` and gno v1.8.1 in
`$(go env GOPATH)/bin`. The snippet fetches master as it was on 14 December
2026; set `REF=v1.8.1` for the tag. The loops list their words literally, so
they write the same records in bash and zsh. `auditpattern` exits with
status 1, because every fixture wants 0 hits and some have more.

Run nothing else with gno meanwhile. A second gno process can hold gno's
module cache lock (`gnovm/pkg/packages/modcache.go:33`, "modcache already
locked"), and a fixture whose `gno test` meets it fails at setup and counts
as a `gno test` failure. `-timeout` is for the whole run, not each fixture
(`cmd/auditpattern/main.go:16`); past it, the fixtures left report
`[timeout]`.

```sh
W=$PWD
T=$(mktemp -d)
REF=9956370d367859acac54491ab8b6a57022ed8662   # master on 14 December 2026; REF=v1.8.1 for the tag
git init --quiet "$T/gno"
git -C "$T/gno" fetch --quiet --depth 1 https://github.com/gnolang/gno "$REF"
git -C "$T/gno" checkout --quiet FETCH_HEAD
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
  go run ./cmd/auditpattern -gno-bin "$(go env GOPATH)/bin/gno" -timeout 60m -format json "$T"/*.yaml > "$T/report.json")
jq -r '.[] | .rule as $r | .fixtures[] | .name as $n | (.pattern_hits // [])[] | "\($r)  \($n)/\(.file):\(.line)"' "$T/report.json"
jq '[.[].fixtures[] | select(.gno_test_ok | not)] | length' "$T/report.json"   # gno test failures: 0
```

With master, the first `jq` prints 14 lines: the 4 `callback_param` lines in
test helpers, then `build.gno:84`, `build.gno:528` and the eight `render.gno`
lines answered below. With `REF=v1.8.1` it prints 15 more, all
`current_guard`.

How long it takes depends on the machine's load. On the machine this was
written on, busy with other work each time, single runs took 7.5, 9.3 and
25.6 minutes; the two last runs, made at the same time at a load average of
33 to 60, took 43.9 minutes each. Hence the 60-minute timeout.

### Every hit, and the answer

All paths are under `gno/r/nym-warren001/world/v1/` unless named.

**`render.gno:64`** `return markdown.PercentEncodeURL(path)`
(`render_markdown_escape`). What it does: `path` is the parameter of the
closure `webPath`, which turns a package path (a room's, the policy's or the
successor's) into a gnoweb link. It is not Render's argument. Why it is not a
problem: those paths come from the chain (`prev.PkgPath()`, `build.gno:64`) or
pass `checkRealmPath` (`build.gno:718-728`, lower case, digits, `-._/`), and
the result is percent-encoded for a link destination. Pinned by:
`TestRenderPages` (`render_pages_test.gno:95`), whose ghost and record pages
of `gno.land/r/rtest/evil/v1` go through `checkPage`; `TestGovernAdmin`
(`govern_test.gno:73`, bad policy paths refused at line 115).

**`render.gno:149`** `return esc(path)` (`render_markdown_escape`). What it
does: `roomLink` prints the path of a room that is gone, through `esc`. Why it
is not a problem: `esc` is `escape(s, false)` (`render.gno:66`), the world's
escaper; the rule wants the word "escape" on the line. Pinned by: `TestEsc`
(`render_test.gno:13`).

**`render.gno:234, 442, 537, 611, 677`** `return notFound(path)`
(`render_markdown_escape`). What it does: `notFound` (`render.gno:218-230`)
cuts the path to 64 bytes on a rune boundary (`maxPathShown`, line 47) and
prints it through `esc`. At line 234 `path` is Render's argument when it is
over 256 bytes (`maxPath`, line 48); at 442, 537, 611 and 677 it is the mux
request path of an unknown room, record, player or page. Why it is not a
problem: clipped and escaped. Pinned by: `TestRenderPages` (unknown routes and
the clipped echo, `render_pages_test.gno:193-197`) and `TestRenderFuzz`
(`render_pages_test.gno:204`), which renders 57 hostile paths (`<script>`,
`\n# injected`, bidi overrides, a path of over 5,000 bytes) and 200
combinations of hostile pieces, and fails on any panic, raw markup or
forbidden rune.

**`render.gno:886`** `return rt.Render(path)` (`render_markdown_escape`). What
it does: hands the path to `p/nt/mux`'s router (`render.gno:876-886`). Why it
is not a problem: every handler looks its argument up and prints only stored,
escaped text, or calls `notFound`. Pinned by: `TestRenderFuzz`.

**`build.gno:528`** `sent := unsafe.OriginSend()` in `Tip`
(`payment_user_call`). What it does: reads the coins attached to a tip. The
rule wants `.IsUserCall()` earlier in the same function. Why it is not a
problem: `Tip` calls `wd.user(cur, true, true)` first (`build.gno:526`), and
`user` refuses anything but a direct wallet call,
`cur.Previous().IsUserCall()` (`world.gno:346-349`), before anything else.
This is the pattern upstream's `docs/resources/effective-gno.md` prescribes
("Verifying inbound Coin payments", line 837; the fix at lines 875-897).
Pinned by: `TestTips` (`owner_test.gno:106`; "code tips" refused with "call
directly from a wallet" at line 126) and
`attacks/suite/v1/filetests/attack_puppet_filetest.gno` ("Tip: warren: call
directly from a wallet").

**`build.gno:84`** `if o := unsafe.OriginCaller(); o != "" && spec.Owner != o`
in `RegisterRoom` (`origin_caller_auth`). What it does: a room registers from
its own realm, so `cur.Previous()` is the room, not a person; the world
believes the owner a room names only if it is the account that signed the
transaction. Why it matters: this stops a realm from registering a room in a
stranger's name without that stranger's signature. It is also `tx.origin`: a
wallet that signs any transaction that reaches an unregistered hostile realm
can be named that realm's owner. The finding stands; it is the first item
under Limits. Pinned by: `attack_framed_filetest.gno` ("mallory signs: ...
refused", and "carol signs: ok"), `TestRegisterRoom` ("framed owner",
`world_test.gno:122`), and the probe `TestLure` (Probes, below).

**`current_guard`, v1.8.1 only: 15 hits.** `cur.Previous()` read without
`cur.IsCurrent()` at `build.gno:63, 204, 631, 688, 706, 839`,
`world.gno:215, 346`, `stewards/v1/stewards.gno:82, 174`, and the rooms'
`owner(cur)` helpers (`rooms/commons/v1/commons.gno:78`,
`rooms/library/v1/library.gno:102`, `rooms/tinker/v1/tinker.gno:78`,
`rooms/observatory/v1/observatory.gno:81`,
`rooms/portalhall/v1/portalhall.gno:72`). What it does: each `cur` is the first
parameter of a crossing function or method, entered with the caller's own
`cur`. Why it is not a problem: v1.8.1's `AGENTS.md` (line 109) and master's
checklist (case 1) say a guard there is always true; master's harness exempts
these and reports 0. Pinned by: `attack_puppet_filetest.gno` (every user entry
point refuses a realm), `attack_register_filetest.gno` (wallet, run, sub-realm
and second registrations refused), `TestPolicyRealm` and `TestSuccession`
(`attacks/suite/v1/suite_test.gno:53`, `130`: only the named realm can accept),
`TestListing` (`stewards/v1/stewards_test.gno:185`, a code realm refused). The
rooms' helpers: `TestRecord` (`rooms/commons/v1/commons_test.gno:292`) pins the
branch `gno test` takes (no signer, so the fixed test owner); on Onyx,
`RoomOwner` of all five rooms is the launch key that signed their addpkg
(read-only `vm/qeval`, 14 December 2026).

## The 11 checks

Each answer is for `world/v1` (W) and `stewards/v1` (S). The case texts are
master's (`docs/resources/gno-ai-contract-review.md`).

### 1. Caller identity

- W: every entry point takes the caller from `cur.Previous()`: players and
  builders through `user` (`world.gno:345-362`), governance through `govern`
  (`build.gno:838-853`), the code-only calls in `RegisterRoom` (63-75),
  `UpdateRoom` (204-208), `AcceptPolicy` (631-633), `AcceptSuccessor` (688-690)
  and `Handover` (706-708). No address parameter is used as identity
  (`TransferRoom`'s `to`, `build.gno:483`, and `DeclareResident`'s
  `sessionKey`, `build.gno:779`, are targets).
- Secondary realm values: none in either realm. The one in our code is in
  `kit.Check(ctx, rlm realm)`, which calls `rlm.IsCurrent()` first
  (`p/nym-warren001/kit/v1/kit.gno:131-134`).
- Realm values handed out (master's checklist, line 283): the world calls room
  code with `cross(cur)` (`world.gno:1296`, `1519`), so the room runs as itself
  and sees the world only as `cur.Previous()`. The probe `borrowed` shows that a
  room can mint no banker and no sub-identity from that value.
- S: `steward` (`stewards.gno:173-188`) takes the caller from `cur.Previous()`
  and checks membership.
- Pinned by: `attack_puppet_filetest.gno`, `attack_reenter_filetest.gno`,
  `attack_deputy_filetest.gno` (`kit.Check`), `TestJoin`
  (`world_test.gno:88`), `stewards/v1/filetests/z_page_filetest.gno` ("from a
  realm: stewards: call directly from a wallet"), and the probe
  `z_borrowed_filetest.gno`.

### 2. Payment guards use `IsUserCall()`

- W: `user` requires `IsUserCall()` (`world.gno:347`) before it reads
  `OriginSend` (353); `Tip` goes through it (`build.gno:526`); `govern` uses
  `IsUserCall()` for the admin (`build.gno:841`). No `IsUser()` anywhere.
- S: `steward` requires `IsUserCall()` (`stewards.gno:175`) before it reads
  `OriginSend` (178).
- Pinned by: `TestTips` (`owner_test.gno:106`), `attack_puppet_filetest.gno`,
  `TestListing` (`stewards_test.gno:185`; coins refused at lines 195-197).

### 3. No exported pointers to mutable state

- W: no exported variables. Exported functions return nothing, a `string`,
  an `address` (`RoomOwner`, `reads.gno:266`), a `bool` (`Solved`, `Holds`)
  or an `int` (`SolvesOf`), except `Handover`, which
  returns the room's stored `DescribeFn` and `VerbFn` to the successor world
  alone (`build.gno:702-712`).
- S: no exported variables; `Propose` returns an `int`.
- Pinned by: `TestSuccession` (`attacks/suite/v1/suite_test.gno:130`) for
  `Handover`; harness `exported_pointer_leak`: 0.

### 4. Caller-supplied callbacks

This is the core of the design, so a reviewer will raise it.

- W: `RegisterRoom` stores a room's `describe` and `handle` (`build.gno:56`,
  `100-101`). The world calls them as `r.describe(cross(cur), ...)` and
  `r.handle(cross(cur), ...)` (`world.gno:1296`, `1519`), only for a listed
  room (`world.gno:1289`, `834`). Their types, `DescribeFn` and `VerbFn`
  (`build.gno:20`, `24`), take `cur realm` first, so every value of them is a
  crossing function and runs as the realm that declared it. A `/p/` package
  cannot declare one: the VM refuses a `/p/` function, closure or method with
  that signature at preprocess (probes `pfunc`, `pclosure`, `pmethod`). That
  closes the gap case 4 describes.
- While room code runs, `locked` is set (`world.gno:1295-1297`, `1518-1520`).
  Every user entry point refuses because the call is not from a wallet; every
  code-only one checks `locked`. The reply is checked by `kit.Validate` against
  the world's own records (`world.gno:1525`) and applied as copies.
- `locked` is set and cleared without `defer`. A panic in room code aborts the
  whole transaction, so nothing of it is committed. Only `gno test`'s `revive`
  can leave it set, and `user` clears a stale lock (`world.gno:350-352`). The
  comment above `user` speaks of a "deferred unlock" (`world.gno:330`); the code
  has no `defer`, and the comment is out of date.
- The harness's `callback_param` rule does not flag `RegisterRoom` (the
  parameters have named types); it flags only test helpers.
- S: no callbacks.
- Pinned by: `attack_reenter_filetest.gno`, `attack_hoard_filetest.gno`,
  `attack_deputy_filetest.gno` (a room registering another room's handler),
  `attack_spam_filetest.gno`, `attack_teleport_filetest.gno`,
  `attack_steal_filetest.gno`, `attack_trap_filetest.gno`, and the `/p/`
  probes.

### 5. Interface parameters

- W and S: no exported function takes an interface. `kit.Spec`, the one struct
  parameter, has plain fields (`kit.gno:75-81`).
- Pinned by: harness `interface_realm_param`: 0.

### 6. No stored realm values

- W and S: no `realm` in a package variable or a struct field.
- One closure captures `cur`: `ask` in `dispatch` (`world.gno:833-839`). It is
  local, called within `dispatch` and never stored. The checklist names
  closure captures (line 291), so this is a literal match; the VM refuses to
  persist a realm value in any case (`AGENTS.md`, master, line 139).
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
  the VM refuses a room's later writes to them.
- Pinned by: `attack_hoard_filetest.gno` ("scribble: cannot directly modify
  readonly tainted object").

### 9. `chain/runtime/unsafe` beside `cur realm`

This check is flagged, and the flag stands: both realms import it.

- Imports: `world.gno:17`, `build.gno:8`, `stewards.gno:31`. No
  `PreviousRealm` or `CurrentRealm` anywhere (harness `unsafe_previous_realm`:
  0).
- Uses: `OriginSend` three times, each after `IsUserCall()`: to refuse coins on
  every call but `Tip` (`world.gno:353`, `stewards.gno:178`; coins sent there
  would be stuck at the realm's address), and to read a tip (`build.gno:528`).
  `OriginCaller` once, for a room's owner (`build.gno:84`).
- Why: in v1.8.1 and on master, `OriginSend` and `OriginCaller` exist only in
  `chain/runtime/unsafe` (`gnovm/stdlibs/chain/runtime/unsafe/unsafe.gno:51`,
  `64`). `AGENTS.md` speaks of `banker.OriginSend()` (line 134), which neither
  version has. effective-gno.md calls the `OriginSend` check with an
  `IsUserCall` guard "the only pattern available" for a payment (lines
  915-916).
- `AGENTS.md` says to delete such an import (line 133), and the checklist to
  flag it (lines 199-201, 284). We did not delete it, for the reasons above.
  The `OriginCaller` use is a limit (below).
- Pinned by: `TestTips`, `TestRegisterRoom`, `attack_framed_filetest.gno`.

### 10. Render sanitizing

- W: everything a player or room wrote goes through `escape`
  (`render.gno:986`): `esc` for markdown, `attr` for gnoweb tag attributes
  (`render.gno:66-67`). Room prose (the room log, blurbs) is also wrapped in
  `foreign.ForeignWithLabel` (`render.gno:295`, `464`). Images are
  percent-encoded `data:` URIs (`svgURI`, `render.gno:1103`). The unknown-path
  echo is clipped and escaped (hits above). Render never calls room code.
- `escape` (markdown case) drops and escapes what `sanitize.InlineText` does
  (strip bidi and zero-width characters, turn line breaks into spaces,
  `EscapeInline`; v1.8.1
  `examples/gno.land/p/nt/markdown/sanitize/v0/sanitize.gno:345-350`), with
  one exception, and also escapes `$`, `@` and `|`. The exception is a fast
  path (`render.gno:994-1001`, `1021-1022`): a text that starts with a letter
  and holds only letters, digits, space and `" % ' + , - . / : ; = ? ^ { }` is
  printed as it is. `EscapeInline` would backslash `-`, `+` and `.` in such a
  text (v1.8.1 `gnovm/stdlibs/chain/markdown/markdown.go:86`). The code's
  comment says these bytes mean nothing to gnoweb's markdown inside a line;
  gnoweb's goldmark extensions (v1.8.1 and master,
  `gno.land/pkg/gnoweb/render_config.go:44-54`) include neither Linkify nor
  Typographer. It is built on `chain/markdown` natives rather than
  on `p/nt/markdown/sanitize/v0`, which `AGENTS.md` names (line 137); the code
  gives gas as the reason (`render.gno:969-974`). Three of those natives are
  marked INTERNAL in the stdlib (a limit, below).
- S: `Render` ignores its path (`stewards/v1/render.gno:18`); a steward's
  reason goes through its own `esc` (`stewards/v1/text.gno:127`).
- Pinned by: `TestEsc`, `TestAttr`, `TestSvgURI` (`render_test.gno:13`, `48`,
  `79`), `TestRenderPages`, `TestRenderFuzz`, `attack_inject_filetest.gno`,
  `attack_echo_filetest.gno`, and for S `TestListing`
  (`stewards_test.gno:294-297`).

### 11. `GetCoins` to read one balance

- W: no `GetCoins` in realm code (only in `owner_test.gno`). `ClaimTips` reads
  one denomination, `GetCoin(sub.Address(), "ugnot")` (`build.gno:557`), with a
  constant denom.
- S: no banker.
- Pinned by: `TestTips` (other denominations stay in the jar),
  `attack_dust_filetest.gno`, `attack_claim_filetest.gno`.

## Probes

`docs/review-probes/` holds packages that are not part of the suite and are
never deployed. CI does not run them: its gno job tests and lints `gno/` and
checks the format of `gno/` and `web/e2e/realms/`
(`.github/workflows/ci.yml:101-120`), so the probes are checked only when
someone runs these commands. Run them in a copy of the workspace:

```sh
T=$(mktemp -d) && cp -R gno "$T/" && cp -R docs/review-probes/* "$T/gno/" && cd "$T/gno"
gno test -v ./r/nym-warren001/probes/...      # ok: z_borrowed_filetest.gno and TestLure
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
- `r/.../probes/lure/v1` is a realm that is not yet a room. Its `Hello`
  registers it as a scenery room owned by `unsafe.OriginCaller()`.
  `r/.../probes/relay/v1` is a realm whose `Greet` calls `lure.Hello`.
  `TestLure` (`r/.../probes/luresuite/v1/lure_test.gno`) hands governance to a
  policy realm first, as on Onyx (and as planned for mainnet). Then carol
  signs `relay.Greet`, and the world records lure as her room, listed.
  mallory rewrites its blurb through `lure.Reword`, and the ghost page shows
  the new words as "A room by" carol's address. mallory cannot hand the room
  on, carol cannot unlist it, and only the policy can.

## Limits

What the code does not protect. Each item was checked in the code.

- **A room's owner is whoever signed the transaction that registered it.**
  `RegisterRoom` compares the owner a room names with `unsafe.OriginCaller()`
  (`build.gno:84`). A realm that has not registered yet can expose any function
  that calls `RegisterRoom` and names the signer, which it can read with
  `unsafe.OriginCaller()` itself. A wallet tricked into signing any transaction
  that reaches that function, directly or through other realms, becomes the
  owner of the room. A room with no code is listed at once (`build.gno:91`), so
  it shows at once under that account in the rooms directory, the changelog
  and its ghost page, "A room by ..." (`render.gno:783`, `812`, `456`). The
  realm can change the room's title, blurb and scene whenever it likes with
  `UpdateRoom` (`build.gno:197-218`). Only the owner can hand the room on
  (`TransferRoom`), and only governance can unlist it (`SetListed`,
  `build.gno:593-610`). The wallet pays that transaction's fee and storage
  deposit, and loses any coins it attached; the world moves nothing else of
  its. Room code that the world is
  running cannot do this, because `RegisterRoom` refuses while it runs
  (`build.gno:57-59`); any other transaction can. The stdlib's own comment on
  `OriginCaller` calls this "gno's tx.origin" and the "tx.origin phishing
  class" (`unsafe.gno:45-50`). The security guide allows `OriginCaller` "only
  when the API intentionally follows the transaction signer through
  intermediate realms" and asks for that to be documented (master,
  `docs/resources/gno-security-guide.md:488`); `build.gno:79-83` documents it.
  Making ownership an offer the named account accepts, as `TransferRoom` and
  `AcceptRoom` do, would close this; the code is frozen, so it was not done.
  Pinned by `attack_framed_filetest.gno` ("carol signs: ok") and the probe
  `TestLure` (through a second realm, under a policy).
- **The owner check is skipped when the origin is empty.** The comment
  (`build.gno:82-83`) says this happens only without a transaction, as under
  `gno test`. It also happens in `vm/qeval`, which sets no origin caller
  (gno v1.8.1 `gno.land/pkg/sdk/vm/keeper.go:2022`) and runs on a store that
  is never committed (`keeper.go:2004`). Genesis loading was not checked.
- **A room with no code is listed without review.** Any realm can register
  one with any title, blurb and scene that pass the world's cleaning
  (`build.gno:91`), and change them later (`UpdateRoom`). Unlisting by the
  stewards is the remedy. Pinned by `TestGovernPolicy`
  (`govern_test.gno:225-233`) and `TestLure`.
- **A listed room can change after review.** `UpdateRoom` lets any registered
  room change its title, blurb, scene and verbs at any time
  (`build.gno:197-218`), and its code can carry a switch its owner flips after
  listing. Nothing in the world sends it back to review. The stewards' page
  tells reviewers to look for both (`stewards/v1/render.gno:140-142`).
- **A listed room can charge its visitors for storage.** A room's code runs in
  the visitor's transaction under the room's authority, and the visitor pays
  the deposit for whatever it, or any realm it calls, stores. The chain
  charges the signer for the storage growth of every realm the transaction
  touched, from one deposit cap (gno v1.8.1 `keeper.go:2477`, `2498`, `2534`,
  `2545`). It refunds a deposit to whoever signs the transaction that frees
  the bytes (`keeper.go:2591-2599`; ugnot is not a restricted denomination on
  Onyx or mainnet, `params/bank:p:restricted_denoms` queried 14 December
  2026), so the room's owner, or the owner of a realm the room called, can
  collect it. Interrealm v2 has no read-only call, so the world cannot prevent
  this. Review before listing is the only gate.
  - The web client caps every command (`Do`, `Join`) at 0.5 GNOT
    (`packages/session-signer/src/gas.ts:6-7`, applied at line 50). Some
    main-key calls raise the cap, a `Dig` for one
    (`web/src/play/engine.ts:48-53`).
  - gnoweb sets no deposit cap: the word "deposit" occurs in
    `gno.land/pkg/gnoweb`, v1.8.1 and master, only in one test file. The
    gnokey command on its function pages (`components/ui/command.html:12-13`)
    has no `-max-deposit`, and the commands that `<gno-form exec>` blocks
    offer (`markdown/ext_forms.go:250`) have none either. gnokey's
    `-max-deposit` defaults to empty (`gno.land/pkg/keyscli/call.go:51-56`).
    Other clients were not checked. The world's own pages tell gnokey users to
    send one (`render.gno:401`, and a warning on every room with code,
    `522-525`).
  - Without a cap, the chain uses its `default_deposit` parameter
    (`keeper.go:2484-2487`): 100 GNOT on Onyx and on mainnet (queried 14
    December 2026). What a room can store in one command is also bounded by
    the gas the visitor signs for; that bound was not measured.
  - Pinned by `attack_leech_filetest.gno` (2 KB a look charged to the visitor)
    and `TestPolicyRealm` (`attacks/suite/v1/suite_test.gno:53`; a room with
    code waits unlisted). No test of ours has room code make a third realm
    store data; that case was read in `keeper.go`, not run.
- **A listed room's code acts inside the visitor's transaction.** Any realm
  that room code calls and that trusts `unsafe.OriginCaller()` sees the
  visitor as the caller. The world refuses `RegisterRoom` while room code runs
  (`build.gno:57-59`, `locked` set at `world.gno:1295-1297` and
  `1518-1520`), and its user entry points refuse any call not made directly
  from a wallet (`world.gno:346-349`). Other realms may not refuse. Review
  before listing is the only gate here too.
- **A room's code also sets the gas of commands in it, and can make them
  fail.** The world does not bound the gas a room's handler or describe func
  uses; the visitor pays the fee. A describe func that panics or returns more
  than 1,024 bytes fails every look and arrival in that room
  (`world.gno:1298-1300`; `kit.gno:47-53` says so to room authors).
  `attack_trap_filetest.gno` shows a room that panics on everything; `home`
  still works because it never calls room code.
- **The council is one steward with a threshold of one.** `init` makes the
  publisher the only steward, threshold 1 (`stewards.gno:82-83`). On Onyx the
  council has 1 member and a threshold of 1, and that member is the world's
  admin (`len(members)`, `threshold`, `members[0]` and the world's `admin` by
  read-only `vm/qeval`, 14 December 2026). That one key can list any room,
  unlist any room but the spawn, move the spawn, offer the succession, hand
  governance to another realm for good, and change the council
  (`stewards.gno:265-305`). If it is lost, no steward can be added.
- **The namespace is the root of trust.** Rooms answer any caller under
  `gno.land/r/nym-warren001/world/` (`kit.gno:21`, `136-138`). Whoever can
  deploy in `nym-warren001` can deploy such a realm. It gets a room's handler
  only through `Handover`, after governance names it successor and it accepts
  (`build.gno:702-712`), or from a room that exports its handler. On Onyx the
  name belongs to the key that is also the admin and the steward
  (`gno.land/r/sys/users.ResolveName`, 14 December 2026).
- **A session key may call `Flag` and play.** `Flag` takes the gate with
  `master` false (`build.gno:742`; its comment, line 733, says so), as `Do`
  does (`world.gno:757`). Whoever holds a player's session key can flag each
  room once in that player's name, and play commands in rooms with code, which
  can charge storage up to the deposit cap of each command it sends. The chain
  counts storage deposits against a session's spend limit, and a refund does
  not give the allowance back (gno v1.8.1 `keeper.go:2629-2637`); this was read
  in the source, not tried on a chain. No Gno test pins the `Flag` rule:
  `gno test` cannot sign with a session key.
- **Nothing at a realm's top level is secret.** `vm/qeval` parses any
  expression and evaluates it in the package, with no check for exported names
  (gno v1.8.1 `keeper.go:2047`, `2057`). On Onyx, read-only queries of
  `world/v1.admin`, `world/v1.locked`,
  `world/v1.slugOf("gno.land/r/someone/commons/v1")` (an unexported function:
  `"commons-2"`) and `stewards/v1.threshold` all answer (14 December 2026).
  `qeval` runs on a store that is thrown away, so it changes nothing. Neither
  realm keeps a secret; a room author should not try to either.
- **The world imports `chain/runtime/unsafe` and `chain/banker`, for the tip
  jar.** `Tip` must know what was sent with the call, and only
  `unsafe.OriginSend` says (check 9). The banker moves a tip into the room's
  jar (`build.gno:533`) and pays the jar out to the owner
  (`build.gno:555-561`). The same `unsafe` import carries `OriginCaller`, the
  first limit above. The stewards import `chain/runtime/unsafe` only to refuse
  coins (`stewards.gno:178`).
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
  reviews commit `3b45dfc`, not this tree (`d6568fc`, the main commit this
  file describes). This lists 50 changed files:

  ```sh
  git diff --stat 3b45dfc d6568fc -- gno/
  ```

  Outside tests, `worldgas`, `attacks/` and `fixtures/` there are 13:
  `kit.gno`; `templates`' `README.md`, `doc.gno`, `door.gno`, `lock.gno` and
  `templates.gno`; `scene`'s `README.md`; `rooms/commons/v1/commons.gno`;
  `stewards/v1/text.gno`; and the world's `build.gno`, `world.gno`,
  `render.gno` and `reads.gno`, with 84, 110, 85 and 13 lines added or
  removed (`git diff --numstat`). Onyx's world has no `Handover`. Read from
  Onyx with `gnokey query vm/qfile` (14 December 2026), the world's four
  files, `kit.gno`, the four `templates` `.gno` files, `commons.gno` and
  `text.gno` are each the `3b45dfc` file plus one trailing newline that the
  query adds.
- The README's Limits section ([README.md#limits](README.md#limits)) also
  covers what is not in this code: counts rest on accounts, player text is
  cleaned but not moderated, the session key lives in the browser, and the
  one-approval Adena grant has not been tried with the live extension.

Not done for this file: no review through the button itself (it sends the code
to an outside service); no fuzzing of Render beyond `TestRenderFuzz`; the
harness was run on the Onyx launch's 13 packages and `worldgas`, not on
`home`, the packages built after the launch, `attacks/`, `fixtures/`, the
spikes or the probes.

## Counts

From `gno/`, with plain `grep`, `find`, `ls` and `wc`:

```sh
ls -d r/nym-warren001/attacks/*/ | wc -l                                                              # 27 packages under attacks/
grep -l -E '^// Package [a-z]+ is a hostile (room|realm)' r/nym-warren001/attacks/*/v1/*.gno | wc -l  # 22 hostile realms
grep -l -E '^// Package [a-z]+ is a hostile room' r/nym-warren001/attacks/*/v1/*.gno | wc -l          # 20 of them rooms
grep -l -E '^// Package [a-z]+ is a victim room' r/nym-warren001/attacks/*/v1/*.gno | wc -l           # 3 victim rooms
grep -l -E '^// Package [a-z]+ is a stand-in policy' r/nym-warren001/attacks/*/v1/*.gno | wc -l       # 1 stand-in policy
ls r/nym-warren001/attacks/suite/v1/filetests/*_filetest.gno | wc -l                                  # 28 attack filetests
grep -c '^func Test' r/nym-warren001/attacks/suite/v1/suite_test.gno                                   # 2 suite test functions
find . -name '*_test.gno' -exec cat {} + | grep -c '^func Test'                                        # 267 test functions
find . -name '*_filetest.gno' | wc -l                                                                 # 98 filetests
find . -name '*_test.gno' | wc -l                                                                     # 62 _test.gno files
```

- The 27 packages under `attacks/` are 22 hostile realms (20 rooms, and the
  realms `duster` and `puppet`), 3 victim rooms (`careless`, `naive`,
  `vault`), 1 stand-in policy (`stewards`) and the suite. An earlier README
  (commit `a75c7de`, line 322) said "26 hostile realms": that counts every
  package but the suite. `README.md:428` and `docs/ARCHITECTURE.md:76`
  say 22.
- The suite's two test functions are `TestPolicyRealm` and `TestSuccession`.
- The 267 test functions and 98 filetests are the whole `gno/` tree (counted
  on 14 December 2026, after the rooms built after the launch were merged): the
  spikes' 4 filetests (`r/nym-warren001/spike/world/v1/filetests`) are
  included, and the spikes have no test functions. The probes are outside
  `gno/` and not counted.
- Every package under `attacks/` is imported by the suite or by another
  attack package.
