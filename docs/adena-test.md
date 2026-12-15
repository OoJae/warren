# Testing Warren with the real Adena extension

Every Adena flow in Warren has been built from Adena's source (v1.23.0 and
v1.24.0) and tested against a stand-in for the extension
(`web/e2e/support/adena-mock.ts`). Nobody has yet run it with the extension
itself. This file is the checklist for that run, which has not been done yet:
by hand, on Onyx, in about an hour.

Run it once on Onyx. After the mainnet launch, repeat the steps marked
**(mainnet too)** there.

## What changed, and what this run must confirm

Three problems were fixed in the web client. Two (the fees and the error
text) were found by reading Adena's source, and their fixes rest on that
reading, not on the extension. The file order was found by running the
chain's own check: it broke the throwaway key too, and the e2e tests show
the fix working on a local chain. Only its Adena half, that Adena signs the
files in the order Warren gives them, rests on the source.

1. **Fees for session-only transactions.** When a transaction holds only
   session messages (a standalone revoke, a renew, Disconnect with
   *Also revoke*, the second approval of a two-approval Join), Adena does not
   simulate it. It signs it with the gas and fee the page passes, and when
   the page passes none, with 2,000,000,000 gas for 0.1 GNOT, which the chain
   refuses (it wants 2 GNOT for that much gas). Warren now passes its own
   gas and fee for these: the gas from a simulation of the transaction (at
   least 2,000,000), or 2,000,000 a message when it cannot simulate, at the
   chain's price. For one message that is about 0.002 GNOT. Steps 10, 11,
   19 and 21 confirm it.
2. **Package files in name order.** The chain refuses a package whose files
   are not sorted by name, and Adena sends them in the order it gets them.
   The Workshop held them as `gnomod.toml`, then the room's file, so the
   default template ("cellar") and "garden" could not be deployed from the
   page at all, with Adena or with a throwaway key. Warren now sorts them.
   Step 16 confirms it.
3. **Adena 1.24's error text and a false notice.** Adena 1.24 reports a
   refusal as `broadcast_tx_sync failed: /std.SomeError`, which Warren did
   not read, so the page said "Something went wrong." It now reads it. And
   the page no longer prints "Adena sends your approvals through …" on
   connecting, which every Adena user on Onyx and mainnet would have seen.
   Step 3 confirms the notice is gone. When Adena is moved to another
   network the page no longer says that Adena switches back: by the source,
   Adena approves each request on the network Warren names and leaves its
   own selection alone. Step 14 checks it.

Step 5 decides the most important open question: whether Join and the play
session really go through in **one** approval.

## Before you start

You need:

- Chrome (or another Chromium browser) with the Adena extension. Open
  `chrome://extensions` and write down Adena's version. This run was written
  for 1.24.0.
- In Adena, two accounts made from a seed phrase (not a Ledger), both on
  Onyx: **A**, funded with at least 5 GNOT from the faucet
  (https://faucet.gno.land: choose Onyx, solve the captcha), and **B**,
  which has never signed anything. B gets its GNOT in step 21.
- Warren built with the fixes. Either the deployed client,
  https://warren-bbn.pages.dev (on 15 December 2026 its code read Adena
  1.24's error text and no longer held the notice of fix 3), or a local dev
  server pointed at Onyx:

  ```sh
  VITE_WARREN_NETWORK=onyx npm run dev -w @warren/web
  ```

  If in step 10 Adena shows a flat 0.1 GNOT fee, the build under test does
  not have the fixes.
- `gnokey` v1.8.1, to read sessions from the chain (reads are free):

  ```sh
  gnokey query auth/accounts/<address>/sessions -remote https://rpc.onyx.testnets.gno.land:443
  ```

- The browser's developer tools open on the Console tab.

For every step, write down in the sheet at the end: whether it passed, what
the page said, and for every approval the fee Adena showed, whether Adena
opened a side panel or a pop-up window, and the transaction hash. Adena
keeps the hash in its transaction history; the Workshop also shows the block.

Warren asks Adena not to show its own result screen, so Adena's window
closes by itself after you approve. That is expected.

## The steps

**0. Set up.** In Adena select account A, set the network to Gno.land
mainnet on purpose (the wrong one), and lock the wallet.

**1. A click right after loading.** Open the game at
https://warren-bbn.pages.dev/play (the **Play** button is on the game's
pages, not on the front page at `/`), hard-reload it (Shift+Reload) and
press Play at once.
Expect: *Connect Adena*, not an *Install Adena* link. Adena loads its script
only once the page has finished loading, so a very fast click may show the
install link: if so, close the dialog and open it again; it must then offer
*Connect Adena*. Note which you saw. In the console, `window.adena.version`
prints Adena's version.

**2. Locked wallet.** Press *Connect Adena*.
Expect: Adena asks for its password, or the page says "Unlock Adena and try
again." Nothing hangs.

**3. Wrong network (mainnet too).** Unlock Adena and press *Connect Adena*
again.
Expect: Adena asks to connect the site, then to switch to Onyx, then the
page opens the Join dialog. Note whether each approval was a side panel or a
pop-up.
Expect **no** line in the terminal starting "Adena sends your approvals
through". (Before the fix it appeared for everyone, because Adena's own Onyx
endpoint is `onyx.rpc.onbloc.xyz`, not Warren's.)

**4. Already connected.** Close the Join dialog, reload the page, press Play
and *Connect Adena* again.
Expect: no connection prompt (Adena remembers the site), no network switch,
no error; the Join dialog opens again.

**5. Join with a play session, one approval (mainnet too).** In the Join
dialog type a name, keep the play session on, press *Join and start a play
session*.
Expect: **exactly one** Adena approval, listing a `Join` call and a
create-session message; a fee Adena simulated, well under 1 GNOT; no red
error in Adena's window. The window closes by itself, the join lines appear
within about 10 seconds, and the chip shows the session (5 GNOT a day).
Write down the hash and the fee. Then:

```sh
gnokey query auth/accounts/<A's address>/sessions -remote https://rpc.onyx.testnets.gno.land:443
```

lists one session, scoped to `vm/exec:gno.land/r/nym-warren001/world/v1`.
If Adena asked twice (once for Join, once for the session), the page says
"Adena took two approvals"; write that down: it is a finding.

**6. Play without pop-ups (mainnet too).** Type `look`, walk (`n`, `s`),
`take` something, say something.
Expect: no Adena window at all; each command gets a receipt.

**7. A main-key command.** Type `drop <something you carry>` (or `give`).
Expect: the terminal says it needs your wallet; one Adena approval with a
fee Adena simulated; the result printed with "main key" in the receipt.

**8. Decline.** Repeat step 7 and press Reject (or close the window) in
Adena.
Expect: "You declined in Adena." Nothing sent; the terminal still works.

**9. Two at once.** Start a main-key command, and while its approval is
still open, start another.
Expect: nothing hangs, and the second one can be approved. Adena closes the
older request when a newer one comes; write down what the page said for the
first (probably "Something went wrong.").

**10. Revoke on its own (mainnet too).** Open the chip and press *Revoke* in
*Your session*.
Expect: one approval whose fee is about **0.002 GNOT** (2,000,000 gas). The
page says "Play sessions revoked on chain", and the sessions query from
step 5 lists none.
If Adena instead shows **0.1 GNOT** and 2,000,000,000 gas, the build lacks
the fee fix: approving gives "The fee Adena signed was under the chain's
price, so nothing happened" (or, in an older build, "Something went
wrong."). Write down which.

**11. Renew (mainnet too).** In the panel press *Start a session* (after
step 10's revoke; it reads *Renew* while a session is active), then press
*Approve in Adena*.
Expect: one approval, a fee of about 0.002 to 0.004 GNOT, the chip active
again, and exactly one session on chain.

**12. Reload.** Reload the page and connect again.
Expect: no new grant asked for; commands stay silent.

**13. Another account.** In Adena switch to account B, then back to A.
Expect: on the switch the page says "Adena switched to another account, so
you stopped playing here." and sends nothing as A. After switching back,
Play continues as A.

**14. Another network.** While connected, switch Adena to mainnet.
Expect: the terminal says "Adena moved to gnoland-1. Warren stays on Onyx
testnet: your play session keeps working, and what you approve in Adena for
Warren still goes to Onyx testnet.", and the session keeps playing. Then type a main-key command (step 7):
the approval Adena shows is on Onyx, because Adena approves on the network
Warren names. Write down whether Adena's own selected network is still
mainnet afterwards (the source says it is). Switch Adena back to Onyx.

**15. Optional: a session account selected in Adena.** If you have one,
select it in Adena and connect.
Expect: a clear message asking you to select your main account. No hang.

**16. Deploy the default template (mainnet too, at your choice).** Open
*Build*. The Door template is picked, named `cellar`. Press
*Preview the cost*: the page says Adena simulates the deploy itself. Press
*Deploy*.
Expect: Adena shows a simulated fee and a storage deposit, and **no** error
about files or sorting. Write down the fee and the deposit.
Approving sends a real package to Onyx under A's address, where it waits
for Onyx's reviewers. If you would rather not, the run has what it needs once
Adena shows a fee and no error: cancel, and the page says "You declined in
Adena."
If you approve: the page shows "Sent at block N" and the status moves on.
Write down the block and the hash.
Before the fix, Adena showed a simulation error and could only be
cancelled.

**17. A second template (mainnet too, at your choice).** Pick *Riddle*
(named `study`), *Preview the cost*, *Deploy*.
Expect: as in step 16.

**18. Optional, only once a deployed room is live and listed.** Onyx's
reviewers must enable the package and the stewards list the room first,
which takes hours. Then *Dig* a way in from the page.
Expect: one approval; the map shows the new exit within a minute.

**19. Disconnect and revoke.** Make sure a session is active (renew if not).
Open the panel, keep *Also revoke the play session* ticked, press
*Disconnect*.
Expect: one approval of about 0.002 GNOT, then "Disconnected, and the play
session is revoked."; the sessions query lists none.
Before the fix: "Disconnected. The revoke did not go through".

**20. Leave (mainnet too).** Connect again and make sure a session is active
(renew if needed). In the panel open *Leave the Warren*, type the word it
asks for, press *Leave*.
Expect: **one** approval holding the `Leave` call and the revoke, with a fee
Adena simulated; afterwards the player is gone and the sessions query lists
none.

**21. An account that has never signed.** Send 2 GNOT from A to B (in
Adena), select B, reload Warren, connect, and Join with a play session.
Expect: the Join dialog shows an estimate (the chain cannot preview for an
account it has no public key for); Adena simulates and the Join goes
through in one approval. Then revoke from the panel: a fee of about 0.002
GNOT (Warren falls back to 2,000,000 gas a message when it cannot simulate).

**22. Optional: a Ledger account.** Deploy a template from the Workshop.
Expect: Adena shows a fee of about 1.1 GNOT (it cannot simulate new code
without a signature, so it uses 1,000,000,000 gas). Check that the approval
returns to the page and the page reports the result.

## The sheet

Copy this and fill it in as you go.

| Step | Pass? | Side panel or pop-up | Fee Adena showed | Tx hash (or block) | What the page said |
|---|---|---|---|---|---|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |
| 6 | | | | | |
| 7 | | | | | |
| 8 | | | | | |
| 9 | | | | | |
| 10 | | | | | |
| 11 | | | | | |
| 12 | | | | | |
| 13 | | | | | |
| 14 | | | | | |
| 15 | | | | | |
| 16 | | | | | |
| 17 | | | | | |
| 18 | | | | | |
| 19 | | | | | |
| 20 | | | | | |
| 21 | | | | | |
| 22 | | | | | |

Also write down: Adena's version, the browser and its version, the date and
time (UTC), and A's and B's addresses.

## What rests only on reading Adena's source

Everything above that says what Adena does. In particular:

- that a session-only transaction is signed unsimulated with the page's gas
  and fee (or 2,000,000,000 gas for 0.1 GNOT without them), and that the
  `gasWanted` and `gasFee` the page passes reach the approval window (the
  whole request is carried into it, and its document is built from them);
- that Adena signs package files in the order given;
- that Adena 1.24 words a refusal `broadcast_tx_sync failed: /std.…` and
  returns a hex hash with no height;
- that Adena approves on the network and through the endpoint the request
  names (`networkInfo`), without changing its own selected network;
- that it closes an older request when a newer one comes (the page hears
  `UNEXPECTED_ERROR` and says "Something went wrong."), and opens a side
  panel only while the click that asked is recent;
- that `GetAccount` reads the account from the chain, so an account that has
  never signed comes with no public key;
- that it injects once the page has loaded.

Where the extension disagrees, the extension is right: write down what it
did.
