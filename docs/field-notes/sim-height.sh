#!/usr/bin/env bash
# Simulation runs one height behind execution: a realm that returns
# runtime.ChainHeight() answers H in `.app/simulate` and H+1 in the block
# that includes the same call, H being the latest committed height. So code
# keyed on the height shows a simulating client one thing and does another.
# Local chains only: it deploys a package and sends one call.
#
#   docs/field-notes/sim-height.sh <rpc> <gnokey home> <key>
#   docs/field-notes/sim-height.sh http://127.0.0.1:26657 /tmp/warren-keys test1
#
# Any local chain will do; docs/field-notes.md starts one with
# `npm run node:dev -w @warren/web`, whose keys directory holds test1 with
# an empty password.
set -euo pipefail

rpc=${1:?rpc}; home=${2:?gnokey home}; key=${3:?key}
case $rpc in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "sim-height.sh deploys a package: point it at a local chain, not $rpc" >&2; exit 2 ;;
esac
gnokey=${GNOBIN:-$(go env GOPATH)/bin}/gnokey
path=gno.land/r/simh$(date +%s)/height
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf 'module = "%s"\ngno = "0.9"\n' "$path" > "$work/gnomod.toml"
cat > "$work/height.gno" <<'GNO'
package height

import "chain/runtime"

// Height returns the height the call runs at.
func Height(cur realm) int64 { return runtime.ChainHeight() }
GNO
flags=(-gas-fee 1000000ugnot -gas-wanted 100000000 -max-deposit 10000000ugnot -broadcast -chainid "${CHAIN_ID:-dev}"
  -remote "$rpc" -insecure-password-stdin -home "$home")
dep=$("$gnokey" maketx addpkg -pkgpath "$path" -pkgdir "$work" "${flags[@]}" "$key" <<< "" 2>&1) ||
  { echo "the deploy failed:" >&2; echo "$dep" >&2; exit 1; }
latest() { curl -s "$rpc/status" | sed -n 's/.*"latest_block_height": *"\([0-9]*\)".*/\1/p'; }
sleep 2 # let the block after the deploy land
echo "latest committed height:      $(latest)"
echo "Height() in simulation:       $("$gnokey" maketx call -pkgpath "$path" -func Height -simulate only "${flags[@]}" "$key" <<< "" 2>&1 | sed -n 's/^(\([0-9]*\) int64)$/\1/p')"
echo "latest committed height:      $(latest)"
out=$("$gnokey" maketx call -pkgpath "$path" -func Height -simulate skip "${flags[@]}" "$key" <<< "" 2>&1) ||
  { echo "the call failed:" >&2; echo "$out" >&2; exit 1; }
echo "Height() in the transaction:  $(sed -n 's/^(\([0-9]*\) int64)$/\1/p' <<< "$out")"
echo "the block that included it:   $(sed -n 's/^HEIGHT: *//p' <<< "$out")"
