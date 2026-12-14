#!/usr/bin/env bash
# What the world's reads cost another realm that calls them in a
# transaction, and what registering a room, UpdateRoom and a stewards' list
# act cost: the rows of docs/api.md that api-gas.sh cannot reach from a
# wallet. It deploys a probe room (a realm with a handler, so it registers
# unlisted), then simulates one call of each probe function (gnokey
# -simulate only), so the probe is the only thing it leaves behind.
# Local chains only.
#
#   docs/field-notes/reads-gas.sh <rpc> <gnokey home>
#   docs/field-notes/reads-gas.sh http://127.0.0.1:26657 /tmp/warren-keys
#
# It expects the chain `npm run node:dev -w @warren/web` starts: the Warren
# launched with test1 as admin and first steward, the council at 1 of 1,
# and the seeded rooms and players (commons, hog, cyrus). Each probe call
# includes the crossing call into the probe itself: the Bare row.
set -euo pipefail

rpc=${1:?rpc}; home=${2:?gnokey home}
case $rpc in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "reads-gas.sh deploys a package: point it at a local chain, not $rpc" >&2; exit 2 ;;
esac
gnokey=${GNOBIN:-$(go env GOPATH)/bin}/gnokey
S=gno.land/r/nym-warren001/stewards/v1
path=gno.land/r/probe$(date +%s)/probe
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf 'module = "%s"\ngno = "0.9"\n' "$path" > "$work/gnomod.toml"
cat > "$work/probe.gno" <<'GNO'
package probe

import (
	"gno.land/p/nym-warren001/kit/v1"
	world "gno.land/r/nym-warren001/world/v1"
)

func init(cur realm) {
	world.RegisterRoom(cross(cur), kit.Spec{
		Owner: cur.Previous().Address(),
		Title: "Probe",
		Blurb: "A room that measures what the world's reads cost.",
		Verbs: "ping",
	}, nil, handle)
}

func handle(cur realm, ctx kit.Ctx) kit.Reply {
	kit.Check(ctx, cur)
	return kit.Say("pong")
}

func Bare(cur realm)              {}
func World(cur realm) int         { return len(world.WorldJSON()) }
func Room(cur realm) int          { return len(world.RoomJSON("commons")) }
func Rooms(cur realm) int         { return len(world.RoomsJSON(1)) }
func Player(cur realm) int        { return len(world.PlayerJSON("cyrus")) }
func Flags(cur realm) int         { return len(world.FlagsJSON("hog")) }
func Journal(cur realm) int       { return len(world.JournalJSON()) }
func Scene(cur realm) int         { return len(world.SceneSVG("commons")) }
func Map(cur realm) int           { return len(world.MapSVG()) }
func Owner(cur realm) string      { return world.RoomOwner("commons").String() }
func Retitle(cur realm) {
	world.UpdateRoom(cross(cur), kit.Spec{Title: "Probe, retitled", Blurb: "Still measuring.", Verbs: "ping"})
}
GNO
flags=(-gas-fee 1000000ugnot -gas-wanted 900000000 -max-deposit 100000000ugnot -broadcast -chainid "${CHAIN_ID:-dev}"
  -remote "$rpc" -insecure-password-stdin -home "$home")
# gasof <gnokey output>: "gas bytes", or "refused: <why>".
gasof() {
  local g b
  g=$(sed -n 's/^GAS USED: *//p' <<< "$1")
  b=$(sed -n 's/^STORAGE DELTA: *\(-*[0-9]*\) bytes/\1/p' <<< "$1")
  if [ -z "$g" ] || grep -q -- '--= Error =--' <<< "$1"; then
    echo "refused: $(grep -m1 -o 'warren: [^"]*\|stewards: [^"]*' <<< "$1" || echo error)"
  else
    printf '%14s %8s' "$g" "${b:-0}"
  fi
}
row() { printf '%-46s %s\n' "$1" "$2"; }

echo "$path on $rpc, $(date -u +%Y-%m-%dT%H:%MZ)"
printf '%-46s %14s %8s\n' "call" "gas used" "bytes"
row "addpkg of the probe (RegisterRoom in init)" \
  "$(gasof "$("$gnokey" maketx addpkg -pkgpath "$path" -pkgdir "$work" -simulate only "${flags[@]}" test1 <<< "" 2>&1 || true)")"
dep=$("$gnokey" maketx addpkg -pkgpath "$path" -pkgdir "$work" -simulate skip "${flags[@]}" test1 <<< "" 2>&1) ||
  { echo "the deploy failed:" >&2; echo "$dep" >&2; exit 1; }
for f in Bare World Room Rooms Player Flags Journal Scene Map Owner Retitle; do
  row "probe.$f()" \
    "$(gasof "$("$gnokey" maketx call -pkgpath "$path" -func "$f" -simulate only "${flags[@]}" test1 <<< "" 2>&1 || true)")"
done
row "stewards Propose(\"list\", probe) at 1 of 1" \
  "$(gasof "$("$gnokey" maketx call -pkgpath "$S" -func Propose -args list -args probe -args "probe: measured, not sent" \
    -simulate only "${flags[@]}" test1 <<< "" 2>&1 || true)")"
