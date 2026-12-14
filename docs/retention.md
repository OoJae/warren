# Retention: what we would measure, and how

The hackathon names six retention checkpoints. This page says how each one would be measured for Warren from public chain data, with the team's own addresses and declared AI left out, and what the measure shows today. The tool is `tools/census/`, which sends GraphQL queries to a tx-indexer and nothing else. Its rules are in `count.mts`, with tests in `count.test.mts` and `indexer.test.mts`.

Nothing here is a forecast. Where this page talks about the future, it says what is planned. It promises no numbers.

## The checkpoints

| Checkpoint | Measured from | Census field | Onyx, 14 Dec 2026, 13:04Z |
|---|---|---|---|
| **Live on mainnet** | Whether the world realm is a live package on `gnoland-1` (`vm/qfile`, `vm/qpaths`) | (a query, not the census) | Not live. Mainnet holds no package under `nym-warren001`, live or parked (`vm/qpaths` and `vm/qinertpaths` both empty, 13:07Z). |
| **Monthly releases** | Each package path under `gno.land/p/nym-warren001/` or `gno.land/r/nym-warren001/` counts once, in the month it went live. On an inert chain that is the month of its `MsgEnablePackage`. The five feasibility spikes of 2 Dec are left out. | `packages.releasesByMonth` | 2026-12: 27 (32 packages deployed and live, 5 of them spikes) |
| **Unique addresses** | Distinct callers of counted transactions | `counted.uniqueAddresses` | 0 (2 before exclusions, both the team's) |
| **Direct realm transactions** | Successful transactions with at least one `MsgCall` whose `pkg_path` is under `gno.land/r/nym-warren001/`, from a caller not left out | `counted.transactions` | 0 (65 before exclusions) |
| **Monthly active users** | Distinct counted callers per calendar month (UTC), and in the 30 days ending at the latest block | `counted.monthlyActiveAddresses`, `counted.activeLast30Days` | none; 0 |
| **Imported by another project** | Packages outside the namespace whose `.gno` files import a `gno.land/p/nym-warren001/` or `gno.land/r/nym-warren001/` path, read from the files of every `MsgAddPackage`. Those deployed by a team address are marked. | `importers.count`, `importers.outsideTheTeam` | 0 |

Every transaction on Onyx so far is the team's. The deploy key sent 47: the 15 launch calls, 3 feasibility-spike calls, and, after 12:31Z today, 12 stewards proposals, 15 `Dig` and 2 `SetOpen` for new rooms. The tour key sent 18: a `Join` and 17 commands signed by its session key. Warren has no players yet who are not its builders. These figures are from the census run at 13:04Z to 13:09Z (head 1,855,164, window 10,000). A second run from 13:09Z to 13:11Z (head 1,855,243, window 25,000) gave the same output apart from the head (below).

## What counts, exactly

- **A direct realm transaction** is a successful transaction with a `MsgCall` into one of Warren's realms. A transaction counts once, however many calls it carries. A call that another realm makes into Warren is not a transaction of Warren's and is not counted. `MsgRun` is not counted: both networks restrict who may send it.
- **Session play counts as the player.** A `MsgCall` signed by a session key carries the main account as its caller. The tour key's 17 session-signed `Do` calls on Onyx are counted under the tour key, as the census shows.
- **Failed transactions** are reported (`everyone.failedTransactions`) and not counted.
- **Per realm.** `perRealm` splits the counts by realm (world, stewards, and any later realm under the prefix), before and after exclusions.

## Who is left out

1. **Team addresses**, listed with their roles in `tools/census/team-addresses.json`:
   - `g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s`, the deploy key: the world's admin and the first steward.
   - `g14z37mthecrtj4ww63sjk6gdcddwls7gktaw5zp`, the tour key: the player `tourguide`.
   - `g1pv5cd4kt8zstu9j9j7j5w99r7qt4k3hpnhzwhj`, the trial account the web client's ghost trial simulates as.

   The file's rule is that every address the team holds or funds goes in before it first calls a Warren realm. The census checks the file's shape before it counts (`checkTeamFile`).
2. **Declared AI.** Every address that made a successful `DeclareResident` call on a Warren world is left out from its first transaction on, because a declared AI is not a person. The file's `declaredAI` list can name more.
3. **Guest pass pool accounts.** Every transaction a pool account of `services/guestpass` signs carries the memo `warren guest pass (team-funded)`. Every address that signed such a transaction, failed or not, is left out from its first transaction on, so the pool's accounts drop out even before anyone lists them in the file. No pool has run on Onyx or mainnet yet.

`excluded` in the output lists each address left out, why, and how many of its transactions were dropped. Anyone can read the file and rerun the census to check that nothing else was dropped.

## What the census cannot see

- **Many accounts, one person.** Addresses are not people. Nothing on chain ties accounts together, so the census counts addresses and says so.
- **Team-funded wallets that nobody listed.** The exclusion is only as good as the file. The rule above, list before the first call, is the defence. The guest pass memo covers the pool, and only the pool.
- **AI that does not declare itself.** `DeclareResident` is voluntary and one-way. An agent that never declares counts as a person.
- **Reading without a transaction.** Ghost visits, gnoweb pages and `vm/qeval` reads leave no transaction and are not counted. Neither are simulations (field notes §6).

## How to run it

```sh
node tools/census/census.mts onyx                    # or mainnet, or an indexer URL
node tools/census/census.mts onyx --window 25000     # the same with another window, to check
node tools/census/census.mts mainnet --prefix gno.land/r/nym-warren001/ --from <height>
```

It prints one JSON object. A run over all of Onyx took about 5 minutes on 14 Dec 2026.

**Check every run with a second window size.** On 14 Dec 2026 we found that the Onyx indexer answers the usual height-and-index cursor with nothing when the query also filters on a message type, so the walk stopped at the first 100 matches of each window (field notes §10). The census now pages by height alone. Two runs with different `--window` values must agree on everything but the head. The numbers above agreed. An earlier run at 12:31Z (head 1,854,616), before that fix, reported 36 transactions, 19 packages and 0 counted. The fixed walk finds the same 36 transactions up to that height. The 29 transactions and 13 packages since then are the team's work after 12:31Z, not something the fix recovered. Warren's own queries never reached 100 matches in a window. The chain-wide query of enables did, and Warren's enables happened to fall within the first 100 of their windows.

## Plans

These are plans, not results:

- **Mainnet.** `tools/launch.sh -n mainnet` sends the launch transactions, and a second run must send none. The README plans it before 18 December 2026. Until then, the mainnet checkpoints stay at nothing, and the census on mainnet has nothing to count.
- **Outside builders.** The world is built for rooms by people outside the team, and none has registered yet ([stewards charter](stewards-charter.md)). Releases by outside builders would show in the world's rooms (`RoomsJSON`), not in `packages`, which counts Warren's own namespace. Imports of the kit or templates would show in `importers`.
- **The census at each checkpoint.** The census is meant to be run, with a check run, at each checkpoint date, and its JSON kept with the date and head height, so anyone can rerun it against the same heights.
