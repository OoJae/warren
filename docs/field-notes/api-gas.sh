#!/usr/bin/env bash
# The gas and storage of each exported world and stewards function that a
# wallet calls, behind the "Costs" column of docs/api.md. Each row is a
# simulation (gnokey -simulate only), so it changes nothing; the few rows
# that need something to exist first (a tip to claim, a room offered, a
# proposal to approve) broadcast that step first, and the script puts the
# council back as it found it at the end. Local chains only.
#
#   docs/field-notes/api-gas.sh <rpc> <gnokey home>
#   docs/field-notes/api-gas.sh http://127.0.0.1:26657 /tmp/warren-keys
#
# It expects the chain `npm run node:dev -w @warren/web` starts (README, "Run
# the web client locally"): the Warren launched with test1 as admin, first
# steward and owner of every room, the council at 1 of 1, and the seeded
# players ada, bob, cyrus, dot, eli and fox, whose keys are in <gnokey home>
# with an empty password. Rows depend on the state they run in (how many
# exits a room has, who is in it), so read them as a size, not a constant.
set -euo pipefail

rpc=${1:?rpc}; home=${2:?gnokey home}
case $rpc in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "api-gas.sh broadcasts set-up transactions: point it at a local chain, not $rpc" >&2; exit 2 ;;
esac
gnokey=${GNOBIN:-$(go env GOPATH)/bin}/gnokey
W=gno.land/r/nym-warren001/world/v1
S=gno.land/r/nym-warren001/stewards/v1
addr() { "$gnokey" list -home "$home" | sed -n "s/^[0-9]*\. $1 (local) - addr: \(g1[0-9a-z]*\) .*/\1/p"; }
cyrus=$(addr cyrus)

# tx <sim|send> <key> <pkg> <func> [-send coins] [args...]: one call; prints
# gnokey's output.
tx() {
  local mode=$1 key=$2 pkg=$3 fn=$4; shift 4
  local extra=() a=()
  if [ "${1:-}" = -send ]; then extra=(-send "$2"); shift 2; fi
  for x in "$@"; do a+=(-args "$x"); done
  local sim=(-simulate skip)
  [ "$mode" = sim ] && sim=(-simulate only)
  "$gnokey" maketx call -pkgpath "$pkg" -func "$fn" ${a[@]+"${a[@]}"} ${extra[@]+"${extra[@]}"} \
    -gas-fee 1000000ugnot -gas-wanted 200000000 -max-deposit 2000000ugnot -broadcast "${sim[@]}" \
    -chainid "${CHAIN_ID:-dev}" -remote "$rpc" -insecure-password-stdin -home "$home" "$key" <<< "" 2>&1
}
# row <label> <key> <pkg> <func> [args...]: simulate and print gas and bytes.
row() {
  local label=$1; shift
  local out gas bytes
  out=$(tx sim "$@") || true
  gas=$(sed -n 's/^GAS USED: *//p' <<< "$out")
  bytes=$(sed -n 's/^STORAGE DELTA: *\(-*[0-9]*\) bytes/\1/p' <<< "$out")
  if [ -z "$gas" ] || grep -q -- '--= Error =--' <<< "$out"; then
    gas="refused: $(grep -m1 -o 'warren: [^"]*\|stewards: [^"]*' <<< "$out" || echo error)"
  fi
  printf '%-44s %14s %8s\n' "$label" "$gas" "${bytes:-0}"
}
send() { tx send "$@" > /dev/null || { echo "set-up failed: $*" >&2; exit 1; }; }
id() { sed -n 's/^(\([0-9]*\) int)$/\1/p' <<< "$(tx send "$@")"; }

echo "$W and $S on $rpc, $(date -u +%Y-%m-%dT%H:%MZ)"
printf '%-44s %14s %8s\n' "call (signer)" "gas used" "bytes"
row "Join(\"probe\") (test1, not a player)"       test1 "$W" Join probe
row "Do(\"look\") (cyrus)"                        cyrus "$W" Do look
row "Do(\"'hello\") (cyrus)"                      cyrus "$W" Do "'hello"
row "Do(\"who\") (cyrus)"                         cyrus "$W" Do who
row "Flag(\"hog\", reason) (cyrus)"               cyrus "$W" Flag hog "probe: a measured report"
row "DeclareResident(\"\", \"bot\", m, o) (dot)"  dot   "$W" DeclareResident "" bot probe-model probe-operator
row "Leave() (fox)"                               fox   "$W" Leave
row "SetOpen(\"hog\", true) (test1)"              test1 "$W" SetOpen hog true
row "TransferRoom(\"hog\", cyrus) (test1)"        test1 "$W" TransferRoom hog "$cyrus"
row "Dig(\"lab\", \"up\", \"hog\", \"\") (test1)" test1 "$W" Dig lab up hog ""
row "Undig(\"commons\", \"south\") (test1)"       test1 "$W" Undig commons south
row "Tip(\"commons\") 1 GNOT (cyrus)"             cyrus "$W" Tip -send 1000000ugnot commons

send cyrus "$W" Tip -send 1000000ugnot commons
row "ClaimTips(\"commons\") (test1)"              test1 "$W" ClaimTips commons
send test1 "$W" TransferRoom lab "$cyrus"
row "AcceptRoom(\"lab\") (cyrus)"                 cyrus "$W" AcceptRoom lab
send test1 "$W" TransferRoom lab "$(addr test1)" # withdraw the offer

row "Propose(\"unlist\", \"hog\") at 1 of 1"      test1 "$S" Propose unlist hog "probe: measured, not sent"
row "Propose(\"spawn\", \"library\") at 1 of 1"   test1 "$S" Propose spawn library "probe: measured, not sent"
row "Propose(\"addmember\", cyrus) at 1 of 1"     test1 "$S" Propose addmember "$cyrus" "probe: measured, not sent"
# A council of two at 2 of 2, for Approve and Cancel; put back below.
send test1 "$S" Propose addmember "$cyrus" "probe: a second steward for api-gas.sh"
send test1 "$S" Propose threshold 2 "probe: 2 of 2 for api-gas.sh"
row "Propose(\"unlist\", \"hog\") at 2 of 2"      test1 "$S" Propose unlist hog "probe: measured, not sent"
n=$(id test1 "$S" Propose unlist hog "probe: open, to approve")
row "Approve(id) that executes unlist (cyrus)"   cyrus "$S" Approve "$n"
row "Cancel(id) (test1, its proposer)"           test1 "$S" Cancel "$n"
send test1 "$S" Cancel "$n"
m=$(id test1 "$S" Propose threshold 1 "probe: back to 1 of 1")
send cyrus "$S" Approve "$m"
send test1 "$S" Propose removemember "$cyrus" "probe: back to one steward"
