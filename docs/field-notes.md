# Field notes: what building Warren taught us about Gno

Notes for Gno's core team, from building one multi-realm application on gno v1.8.1, Onyx (`onyx-1`) and mainnet (`gnoland-1`). Each note says what we saw, how we measured it, when, and the command that reproduces it. The scripts are in [`field-notes/`](field-notes/). Source references are to gno tag `v1.8.1` (commit `296f29a`).

**Local chain.** Notes 1, 2, 5, 6 and 9 run against a local gnodev v1.8.1 with the Warren launched and seeded. The scripts refuse any RPC that is not `127.0.0.1` or `localhost`.

```sh
WARREN_RPC_PORT=26657 WARREN_KEYS_DIR=/tmp/warren-keys npm run node:dev -w @warren/web
```

Its key store holds `test1` (the public gnodev key) and six players, all with empty passwords. Every gas figure below is **gas used**, from `gnokey maketx ... -simulate only` unless the note says otherwise. The other notes only read from Onyx and mainnet (RPC and tx-indexer queries).

---

## 1. What code costs per transaction: functions, files, methods, package variables

Each pair of throwaway realms below differs in one thing. The figure is the gas of one call into the realm, after it is deployed.

| Realm | Gas used | Difference |
|---|---|---|
| `Hit()` alone | 958,151 | |
| plus 20 functions nothing calls | 1,028,101 | +69,950, ~3.5k each |
| plus 80 functions nothing calls | 1,236,981 | +278,830, ~3.5k each |
| `Hit()` plus `h()`, not called | 961,611 | |
| `Hit()` calls `h()`, same file | 1,030,581 | **+68,970** to call a function the first time |
| `Hit()` calls `h()`, `h` in a second file | 1,099,565 | **+68,984** for the second file |
| `Hit()` and `type T struct{ n int }` | 1,022,061 | |
| the same `T` with 20 methods nothing calls | 1,226,691 | +204,630, ~10.2k each |
| `n++` on a package variable (80 functions in the package) | 1,847,818 | |
| `n++` on the same variable, held by a second reference (`var escapes = [...]any{&n}`) | 1,580,410 | the plain write costs 267,408 more |

What this means for a builder: every function or method declared costs something on every transaction into the package, whether or not it runs. Every function and every file that does run costs about 69k more. Both are flat costs, independent of what the code does. Writing a plain package variable cost 267k more than writing the same variable when it is an object of its own. We think the package block is re-stored on a plain write, but we did not trace that in the VM. The world realm is written around this: built-ins are inlined into one `switch`, and the counters are kept behind a second reference (`escapes` in `world.gno`).

- **Measured:** 14 Dec 2026, 12:31Z and 12:32Z, two runs on the same chain, with the same numbers row for row.
- **Reproduce:** `docs/field-notes/ab-gas.sh http://127.0.0.1:26657 /tmp/warren-keys test1`

## 2. `strings` is interpreted, and paid per byte

`strings.Index` is Gno source (`gnovm/stdlibs/strings/strings.gno:1028`). For a one-byte needle it calls `bytealg.IndexByteString`, which is a Gno loop too (`gnovm/stdlibs/internal/bytealg/indexbyte_generic.gno:16`). `chain/markdown.MatchCharsetN` is declared in `chain/markdown/markdown.gno:87` and implemented in Go (`markdown.go:264`). One realm calls each over a string of `a`s, and `strings.Index` looks for a byte the string does not contain:

| Call | 100 B | 1,100 B | Per byte |
|---|---|---|---|
| `strings.Index(s, "~")` | 1,588,726 | 5,924,736 | **4,336 gas** |
| `markdown.MatchCharsetN(s, ...)` (is it all lower case?) | 989,483 | 1,000,162 | **10.7 gas** |

That is about 400 times more per byte. At Onyx's price, scanning 1 KB with `strings.Index` costs about 0.004 GNOT. Warren checks words and text with `MatchCharsetN`: `kit.IsWord`, `kit.Clean`'s fast path and the stewards' reason check. It falls back to a rune loop only for text that is not printable ASCII. The stewards do not search `RoomJSON` for its `listed` field, because that `strings.Index` would cost several million gas (`checkTarget` in `stewards.gno`).

- **Measured:** the same runs as note 1.
- **Reproduce:** the same script, rows `scan:`.

## 3. `vm/qeval` evaluates any expression in the package, unexported names included

A query evaluates an expression in the package's scope (`QueryEval`, `gno.land/pkg/sdk/vm/keeper.go:1956`). Nothing restricts it to exported names, so unexported functions and variables answer like exported ones:

```sh
gnokey query vm/qeval -remote https://rpc.onyx.testnets.gno.land:443 \
  -data 'gno.land/r/nym-warren001/world/v1.slugOf("gno.land/r/someone/commons/v1")'   # ("commons-2" string)
#   ...world/v1.admin            -> ("g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s" .uverse.address)
#   ...world/v1.nplayer          -> (1 int)
#   ...stewards/v1.threshold     -> (1 int)
#   ...stewards/v1.itoa(42)      -> ("42" string)
```

`slugOf` is the world's private slug allocator. The answer `commons-2` shows that `commons` is taken. For a realm author, "unexported" does not mean "unreadable". Every helper is a free entry point for queries, and anything computable from a realm's state can be computed by anyone. That is no secret on a public chain, but it is easy to forget when deciding what to put in a package. We did not test whether a state change made inside a qeval persists. The keeper calls the query read-only.

- **Measured:** 14 Dec 2026, 12:34Z and again at 12:56Z, on Onyx. Also on the local chain, where `wd.shelfOf("alice")` and `locked` answered the same way.
- **Reproduce:** the commands above.

## 4. The storage deposit is charged at enable, to the creator

Under the inert package policy (`code_submission_policy` is `"inert"` on Onyx and mainnet), a `MsgAddPackage` parks a package and a `MsgEnablePackage` from an approver makes it live. On Onyx, every byte of Warren's deposit was charged in the enable transactions and none in the deploys:

| | Transactions | Gas used | Storage deposit |
|---|---|---|---|
| `add_package`, signed by the deploy key | 13 | 1,235,084,744 | 0 B |
| `enable_package`, signed by approver `g1yaee4f2qt8yyzse54wq7r897ndupnvxcyl6adz` | 13 | 350,428,344 | 362,091 B, 36.21 GNOT |

What the source says (`gno.land/pkg/sdk/vm/keeper_inert.go`, `EnablePackage`):

- `init` runs at enable, with the **creator** as `OriginCaller` (lines 316 to 335). The chain shows it. Each launch room's enable transaction carries the world's `Register` event with `owner` set to the deploy key, not the approver.
- The deposit is taken from the creator, capped by the `max_deposit` stamped at submit (lines 373 to 429). The world's record of each room (10,581 to 10,842 B on Onyx) was charged in the room's enable, to the room's creator.
- If the creator cannot pay at enable, the enable fails and the package stays parked until they can (the comment at lines 410 to 418). We did not hit this case.

What this means for a builder: the deploy transaction shows no deposit. The money leaves at enable, possibly hours later and in a transaction you did not sign, so keep the deploying account funded until the package is live. Some of Warren's `max_deposit` stamps were far above what enable took: `kit` declared 6,160,000 ugnot and was charged 1,351,500. The approver pays the enable's gas.

- **Measured:** 14 Dec 2026, 12:46Z, from the Onyx tx-indexer (`StorageDepositEvent` in each transaction's response).
- **Reproduce:** `node docs/field-notes/enable-deposits.mts onyx nym-warren001 1836000 1842200`

## 5. Simulation runs one height behind execution

A realm that returns `runtime.ChainHeight()` answers **H** in `.app/simulate` and **H+1** in the block that includes the same call, where H is the latest committed height. Five runs gave 237/238, 247/248, 251/252, 255/256 and 259/260 (simulation/transaction). The transaction always landed in block H+1.

What this means for a builder: code keyed on the height shows a simulating client one result and executes another. In Warren, that code is presence (players active in the last 1,800 blocks), the stewards' proposal expiry (168,000 blocks) and anything a room derives from `ctx.Height`. A preview at a boundary can disagree with the result. Clients should not treat a simulated answer that depends on the height as a promise.

- **Measured:** 14 Dec 2026, about 12:30Z to 12:33Z.
- **Reproduce:** `docs/field-notes/sim-height.sh http://127.0.0.1:26657 /tmp/warren-keys test1`

## 6. Unsigned simulation: anyone can preview a call as any account whose public key is on chain

`.app/simulate` checks no signature unless the transaction carries code. In `tm2/pkg/sdk/auth/ante.go:226`, `verifySig := !simulate || (opts.RequireSigForSimulate != nil && opts.RequireSigForSimulate(tx))`. gno.land sets that option to `txCarriesCode` (`gno.land/pkg/gnoland/app.go:178`), which is true only for `MsgAddPackage`, `MsgRun` and `MsgEnablePackage` (`app.go:1445`). So a `MsgCall` with an empty signature, naming an account and carrying that account's public key, is executed in simulation as that account. The caller gets the result, the events and the gas.

On Onyx, `Do("look")` as the tour key, with an empty signature: gas used 10,567,975, deposit 0, the account's sequence 2 before and 2 after, answered in 990 ms. On the local chain, the same call as a seeded player used 7,338,208 gas.

What this means for a builder: a realm cannot hide a function's output behind "only the signer sees it". Anyone can preview any account's view, though all realm state is public anyway. The useful side is that a client can estimate gas for a `MsgCall` without holding the key. Warren's web client does that to size a call before it asks Adena to sign (`web/src/play/adena.ts`). The account needs a public key on chain, which means it has signed at least once, and enough ugnot to cover the probe's fee.

- **Measured:** 14 Dec 2026, 12:33Z (local), 12:33Z and 12:44Z (Onyx, read-only; nothing is broadcast).
- **Reproduce:** `node docs/field-notes/unsigned-sim.mts onyx g14z37mthecrtj4ww63sjk6gdcddwls7gktaw5zp look`

## 7. How long review takes: deploy to enable on mainnet and Onyx

For every `MsgEnablePackage`, the indexer gives `pkg_height` (the deploy's block) and the enable's block. The wait is the time between the two blocks. We counted packages deployed on or after 8 December 2026:

| | Mainnet | Onyx |
|---|---|---|
| Deployed since 8 Dec | 399 | 2,040 |
| Enabled | 132, all by one approver (`g1yaaa6rcp4ew5yjzdj4yms596wx2dtrj3a86704`, one of the 4 in `pkg_approvers`) | 1,772, all by `g1yaee4f2qt8yyzse54wq7r897ndupnvxcyl6adz` |
| Wait: min / p10 / median / p90 / max | 60.1 / 60.1 / 60.3 / 122.5 / 301.9 minutes | 0.3 / 0.4 / 0.6 / 1,278.8 / 2,343.1 minutes |
| Distribution | 112 enabled 1 to 2 h after deploy, 12 at 2 to 3 h, 8 later | 1,434 within the first hour; the rest spread up to 39 h |
| Rejected on chain (`MsgRejectPackage`) | 0 | 0 |
| Not enabled yet | 263 (median 46.4 h since deploy, max 127.6 h) | 132 (median 72.2 h, max 156.0 h) |

No mainnet package in the window was enabled sooner than 60 minutes after its deploy. We found no delay in the v1.8.1 keeper, so the floor comes from the approver, not the chain. Warren's 13 launch packages on Onyx waited 168 to 293 minutes on 13 and 14 Dec. Its 14 packages deployed on 14 Dec from 12:12Z waited 0.4 to 0.9 minutes. "Not enabled" counts both packages still in review and packages declined without an on-chain reject; the chain cannot tell them apart.

What this means for a builder: plan at least an hour between a mainnet deploy and the first call. A package can be submitted while its imports are still parked, and Warren's `tools/deploy.sh` does that. On Onyx it sent all 13 launch packages in 21 minutes on 13 Dec. The approver enabled them in three batches, in import order: `kit`, `mapsvg` and `scene` at 22:00; `grammar`, `kittest` and `templates` at 23:01; the world, the stewards and the rooms at 00:06.

- **Measured:** 14 Dec 2026. Mainnet 13:04Z to 13:10Z (head 2,280,123), then 13:10Z to 13:13Z with another window size (head 2,280,217). Onyx 13:12Z to 13:18Z (head 1,855,299), then 13:13Z to 13:21Z with another window size (head 1,855,312). Each pair agreed on every enable. The second Onyx run saw one more deploy, still waiting, made between the two heads. These runs use the corrected walk (note 10). Earlier runs that day, before the fix, lost Onyx enables, while mainnet had too few per window to be affected.
- **Reproduce:** `node tools/census/review-times.mts mainnet --since 2026-12-08` (and `onyx`). Run it again with `--window 25000` to check.

## 8. Adena: a session-only request falls back to a fee the chain refuses (read from Adena's source, not run)

We read Adena's source at tag `v1.23.1` (commit `b831866`, 4 Dec 2026) and at `main` (commit `ee9dd38`, 14 Dec 2026, package version 1.24.0, untagged). Both behave the same:

- `packages/adena-extension/src/common/constants/tx.constant.ts`: `DEFAULT_GAS_WANTED = 2_000_000_000`, `DEFAULT_GAS_FEE = 100_000`.
- `src/services/transaction/transaction.ts` (lines 222 to 226 on `main`): a document's fee is `gasFee || DEFAULT_GAS_FEE` ugnot and its gas `gasWanted || DEFAULT_GAS_WANTED`.
- `src/hooks/wallet/transaction-gas/session-admin-static-fee.ts`: a document whose messages are **all** create-session, revoke-session or revoke-all-sessions keeps its fee as is. `src/hooks/wallet/use-network-fee.ts` (lines 58 to 62) turns gas simulation off for such a document.
- `src/pages/popup/wallet/approve-transaction-main/index.tsx` (lines 441 to 448): the dApp's `gasWanted` and `gasFee` are passed into `createDocument`.

So if a dApp asks Adena to sign a session-only document without `gasWanted` and `gasFee`, the document says 100,000 ugnot for 2,000,000,000 gas. Onyx and mainnet price gas at 1 ugnot per 1,000 (`auth/gasprice`), so that much gas needs 2,000,000 ugnot, 20 times more. The block gas limit is 3,000,000,000 on both, so the gas itself passes. The fee check in `CheckTx` refuses it (`EnsureSufficientMempoolFees`, `tm2/pkg/sdk/auth/ante.go:548`). A document that mixes a session message with anything else is simulated and priced normally. Warren's join sends `Join` and `m_create_session` together and sets its own gas and fee. **We did not run this against the extension.**

- **Read:** 14 Dec 2026.
- **Reproduce:** `git clone --depth 1 --branch v1.23.1 https://github.com/onbloc/adena-wallet` and read the files above.

## 9. `MsgAddPackage` needs its files sorted by name, and the error says "invalid package path"

`gnokey` sorts a package's files before it builds the message, so the rule shows only in code that builds `MsgAddPackage` itself, such as a web client deploying from the browser. The script builds a transaction with `gnokey maketx addpkg -broadcast=false`, reverses the file list (`gnomod.toml`, then `a.gno`), signs it and broadcasts it.

- Unsorted: included at height 292, **625,310 gas used**, then refused in `DeliverTx` with `Data: invalid package path` and `mempackage "gno.land/r/unsorted…/pkg" has unsorted files`. It passes `CheckTx`, so the fee is spent.
- The same package sorted: `OK!` at height 294, 2,543,115 gas.

The check is in `MemPackage.ValidateBasic` (`tm2/pkg/std/memfile.go:122-131`), reached from `AddPackage` (`gno.land/pkg/sdk/vm/keeper.go:883`) through `gno.ValidateMemPackageAny` (`gnovm/pkg/gnolang/mempackage.go:1191`). The error type is the invalid-path type even when the path is fine, which sent us looking at the path first.

- **Measured:** 14 Dec 2026, local chain.
- **Reproduce:** `docs/field-notes/unsorted-addpkg.sh http://127.0.0.1:26657 /tmp/warren-keys test1`

## 10. Tooling: a common cursor shape returns nothing from the tx-indexer

This is a note about the indexer, not the chain. A cursor that pages by height and index, `_or: [{block_height: {gt: H}}, {_and: [{block_height: {eq: H}}, {index: {gt: I}}]}]`, answers with no rows when the same `where` also filters on a message (`messages: {typeUrl: {eq: "enable_package"}}`). The query returns no error and no sign that anything is missing. Measured on the Onyx indexer, in window 1,710,001 to 1,720,000, after the first page of 100 enables (the last at height 1,717,344, index 1):

| `where`, besides `block_height < 1,720,001` | Rows |
|---|---|
| that `_or` cursor, `success`, message filter | **0** |
| that `_or` cursor, message filter only | **0** |
| that `_or` cursor, `success` only | 100 |
| an `_or` with only the `gt` branch, `success`, message filter | 9 |
| `block_height > 1,717,344`, `success`, message filter | 9 |

A walk with that cursor therefore stops at the first 100 matches of whatever range it pages through. Our census did this until 14 Dec 2026. Its first published numbers agreed across two window sizes only because the walk lost the same rows both times. Review times on Onyx did not agree, and that exposed the bug. `tools/census/indexer.mts` now pages by height alone: each page starts again at the last height it saw, rows are kept once by height and index, and a block whose matches fill a page is read on its own. `tools/census/indexer.test.mts` runs the walk against a fake indexer that refuses `_or`. Separately, `getBlocks` queries have a 30-second deadline. One batch spanning 276,000 blocks hit it, while 6,000 blocks answered in 1.3 s, so block times are read in batches of at most 25 heights within 5,000 blocks.

- **Measured:** 14 Dec 2026, 13:05Z and 13:08Z, with the same rows both times.
- **Reproduce:** `node docs/field-notes/indexer-cursor.mts onyx 1710001 1720000`. To check any census run, run it again with another `--window`: the two must agree.
