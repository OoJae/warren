# Phase 1 spikes — results (2026-12-02, Onyx `onyx-1`)

All five go/no-go spikes from the build plan passed. Everything below is
reproducible from `gno/r/nym-warren001/spike/*` and `spikes/session-js/`.

Toolchain: gno/gnokey/gnodev built from gnolang/gno tag `v1.8.1` (Onyx runs
v1.8.1-rc.1). Namespace `nym-warren001` registered on Onyx via
`r/sys/namereg/v0.Register` (tx `FE0y8utS+VQb5lxd5MZFiQ7PVh96nl/R8aLYWx/Hnkc=`).
Dev key `g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s` funded by the official
agent faucet (`https://faucet-agent.onyx.testnets.gno.land/fund`).

## (a) Stored foreign crossing callbacks — GO

A room realm registers `func(cur realm, ctx kit.Ctx) kit.Reply` with the core
from its `init(cur realm)`; a user's `MsgCall` to `world.Do` invokes it with
`handle(cross(cur), ctx)`. The room mutates only its own state; the core
copies the reply's primitives into its own memory.

| Check | Local filetest | Onyx |
|---|---|---|
| Happy path (`pull` twice, room state + core state) | `z1_happy` ✅ | `Bu5VwlnKYMI0g+LCYqqKpsf9iC1dYcCIwgHkRoDadG0=` ✅ 4.30M gas |
| Re-entrancy (room calls back into core mid-handler) | `z2_reenter` ✅ refused | refused in simulation ✅ |
| Teleport (room moves player via a foreign exit) | `z3_teleport` ✅ refused | refused in simulation ✅ |
| Non-user caller (a realm drives `Do`) | `z4_notuser` ✅ refused | n/a |
| Late registration (new room joins a live world) | — | `echo/v1` deployed after `world/v1` ✅ |

Packages: `p/nym-warren001/spike/kit/v1`, `r/nym-warren001/spike/{world,trapdoor,mallory,echo}/v1`
— each went live under gpao 25–40 s after `addpkg`.

## (b) Session-signed commands — GO

Session created by the master (`gnokey maketx session create`), allow-path
`vm/exec:gno.land/r/nym-warren001/spike`, spend limit 2 GNOT/day, 24 h expiry
(tx `jfSKJ6rp0awAJeH8fxNuH1IIZznr1z6aUc/J4j5mfzw=`).

- **gnokey** (`-master` flag): `Do(echo, look)` → realm sees
  `actor=<master>`, `GetSessionInfo()` → `isSession=true`, session key, expiry,
  allow-path (tx `teXFrOPzDSXedfMxBchb+o4hs3pSqK5ai6oOck8igSA=`).
- **JavaScript** (`spikes/session-js/spike.mjs`, stock gno-js-client 4.0.0):
  sign with the session key using the *session account's* number/sequence
  (`auth/accounts/<master>/session/<session>`), then set
  `signatures[i].session_addr` (not part of sign bytes). Simulate first, then
  re-sign with gas ×1.2: **3.85M gas simulated, fee 4,626 ugnot** (tx
  `A2259AA0665B08AF79F33367BA60B2CC195024A98D2C008C56FAD9578157B564`).
- Gotcha found: empty coin fields must be `""` (not `[]`) or the node rejects
  the tx as non-canonical (`first difference at byte 1`).
- Remaining (needs a human in a browser): Adena `DoContract` with
  `/auth.m_create_session` for a browser-generated secp256k1 key.

## (c) Indexer attribution — GO

The Onyx tx-indexer records the session-signed tx with
`caller = g1h32vs2xsguxu3pr7cayzdsgpwjhuxnhlvh882s` (the master), so
unique-address metrics count real players, not session keys.

## (d) Cost of a cross-realm command — GO

| Action | Gas | Fee at floor | Storage deposit |
|---|---|---|---|
| `Do` into a room (master) | 4.30M | 0.0043 GNOT | +436 B (0.044 GNOT, first write) |
| `Do` into a room (session, JS, tight gas) | 3.85M | 0.0046 GNOT | +374 B |
| Namespace registration | 32.5M | 0.03 GNOT | +3,168 B (0.32 GNOT) |
| Package deploy (small) | 6.9–12.7M | ≤ 0.013 GNOT | per package |

## (e) SVG in gnoweb — GO (with limits)

gnoweb's image policy (`gno.land/pkg/gnoweb/markdown/ext_imgvalidator.go`)
rejects every `data:` URI except `data:image/svg+xml`, with no size cap of its
own. Real limits: `vm/qrender` output ≤ 1 MiB and the query gas cap. SVG in
`<img>` cannot run script but SMIL animation plays — fine for scenes and
journey cards. Render gas for the real scene renderer is measured in Phase 2.

## Design consequences carried into Phase 2

1. Core keeps a **re-entrancy lock** while foreign code runs; every core entry
   point refuses while it is held.
2. Core **copies strings** out of `kit.Reply` into core-allocated slices; it
   never stores a room's slices (they are stamped with the room's PkgID).
3. Room handlers are **unexported** and check `ctx.Room == cur.PkgPath()`
   (confused-deputy guard); crossing funcs can't live in `/p/`, so templates
   are plain helpers the room's handler calls.
4. Session signer = stock js-client + post-sign `session_addr` patch + tight
   simulated gas; upstreamable as a small tm2-js-client PR.
