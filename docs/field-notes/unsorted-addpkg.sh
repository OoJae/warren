#!/usr/bin/env bash
# MsgAddPackage needs its files sorted by name. gnokey sorts them when it
# builds the message, so this script builds the transaction with gnokey
# (-broadcast=false), reverses the file list in the JSON, signs it and
# broadcasts it. The chain takes it into a block (CheckTx passes, so the fee
# is spent) and fails it in DeliverTx with "invalid package path" and
# `mempackage "<path>" has unsorted files` (gno v1.8.1:
# tm2/pkg/std/memfile.go, MemPackage.ValidateBasic, reached from
# gno.land/pkg/sdk/vm/keeper.go through gno.ValidateMemPackageAny).
# Then it sends the same package with gnokey's own order, which passes.
# Local chains only.
#
#   docs/field-notes/unsorted-addpkg.sh <rpc> <gnokey home> <key>
#   docs/field-notes/unsorted-addpkg.sh http://127.0.0.1:26657 /tmp/warren-keys test1
set -euo pipefail

rpc=${1:?rpc}; home=${2:?gnokey home}; key=${3:?key}
case $rpc in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "unsorted-addpkg.sh deploys a package: point it at a local chain, not $rpc" >&2; exit 2 ;;
esac
gnokey=${GNOBIN:-$(go env GOPATH)/bin}/gnokey
chainid=${CHAIN_ID:-dev}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/pkg"
path=gno.land/r/unsorted$(date +%s)/pkg
printf 'module = "%s"\ngno = "0.9"\n' "$path" > "$work/pkg/gnomod.toml"
printf 'package pkg\n\nfunc A() int { return 1 }\n' > "$work/pkg/a.gno"
addr=$("$gnokey" list -home "$home" | sed -n "s/^[0-9]*\. $key (local) - addr: \(g1[0-9a-z]*\) .*/\1/p")

# send <tx.json>: sign at the account's current sequence and broadcast.
send() {
  local acct seq num
  acct=$("$gnokey" query "auth/accounts/$addr" -remote "$rpc")
  seq=$(sed -n 's/.*"sequence": "\([0-9]*\)".*/\1/p' <<< "$acct")
  num=$(sed -n 's/.*"account_number": "\([0-9]*\)".*/\1/p' <<< "$acct")
  "$gnokey" sign -tx-path "$1" -chainid "$chainid" -account-number "$num" -account-sequence "$seq" \
    -home "$home" -insecure-password-stdin "$key" <<< "" > /dev/null 2>&1 || { echo "gnokey sign failed" >&2; exit 1; }
  "$gnokey" broadcast "$1" -remote "$rpc" 2>&1 || true
}

"$gnokey" maketx addpkg -pkgpath "$path" -pkgdir "$work/pkg" -gas-fee 1000000ugnot -gas-wanted 100000000 \
  -max-deposit 10000000ugnot -broadcast=false -home "$home" "$key" > "$work/sorted.json"
# Reverse the files: gnokey wrote a.gno, gnomod.toml.
node -e '
const fs = require("node:fs");
const t = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
t.msg[0].package.files.reverse();
console.log("files in the message: " + t.msg[0].package.files.map((f) => f.name).join(", "));
fs.writeFileSync(process.argv[2], JSON.stringify(t));
' "$work/sorted.json" "$work/unsorted.json"

echo "== unsorted =="
out=$(send "$work/unsorted.json")
grep -E '^(GAS USED|HEIGHT):' <<< "$out" || true
grep -o 'Data: invalid package path' <<< "$out" | head -1 || true
grep -o 'mempackage "[^"]*" has unsorted files' <<< "$out" | head -1 || echo "(no unsorted-files refusal: the chain took it)"

echo "== sorted, as gnokey built it =="
out=$(send "$work/sorted.json")
grep -E '^(OK!|GAS USED:|HEIGHT:)' <<< "$out" || true
