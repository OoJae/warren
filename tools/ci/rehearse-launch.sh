#!/usr/bin/env bash
# Rehearse the launch (tools/launch.sh) on a fresh local gnodev, stopping it
# part-way and starting it again, as an operator or a restarted machine
# would:
#
#   run 1  killed once 5 packages are submitted
#   run 2  killed once the Threshold is closed (all 14 packages are in)
#   run 3  killed between two of the council's proposals (list library,
#          then list tinker)
#   run 4  to the end
#   run 5  must send nothing
#
# Then it checks that the five runs sent 29 transactions in all, none twice,
# and that the world ends as the launch means it to: the spawn, the policy,
# every launch room's listed and open flags, exits and place on the map,
# the council's record (accept, five lists, the spawn), and the front page
# (r/nym-warren001/home) drawn from the world, within its size cap. With -s
# it runs the launch straight through instead (29 transactions, then a
# second run with none).
#
# usage: tools/ci/rehearse-launch.sh [-s]
#
# Local only: it starts gnodev itself (GNODEV, default $(go env GOPATH)/bin)
# on 127.0.0.1:WARREN_REHEARSAL_RPC_PORT (default 29857) and gnoweb on
# WARREN_REHEARSAL_WEB_PORT (default 9888), signs with gnodev's public test1
# key in a throwaway gnokey home, and stops gnodev and removes its files at
# the end (WARREN_REHEARSAL_KEEP=1 keeps them, and prints where).
set -euo pipefail

STRAIGHT=
[ "${1:-}" = -s ] && STRAIGHT=1
REPO=$(cd "$(dirname "$0")/../.." && pwd)
RPC_PORT=${WARREN_REHEARSAL_RPC_PORT:-29857}
WEB_PORT=${WARREN_REHEARSAL_WEB_PORT:-9888}
GOBIN=$( (go env GOPATH 2>/dev/null || echo "$HOME/go") | sed 's,$,/bin,')
GNODEV=${GNODEV:-$GOBIN/gnodev}
GNOKEY=${GNOKEY:-$GOBIN/gnokey}
RPC=http://127.0.0.1:$RPC_PORT
NS=gno.land/r/nym-warren001
TEST1=g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5
# gnodev's well-known, publicly documented test1 key (dev chains only).
TEST1_MNEMONIC="source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast"
EXAMPLES=gno.land/p/nt/avl/v0,gno.land/p/nt/seqid/v0,gno.land/p/nt/ufmt/v0,gno.land/p/nt/mux/v0,gno.land/p/nt/testutils/v0,gno.land/p/nt/markdown/foreign/v0,gno.land/p/moul/txlink/v0

say()  { printf '[rehearsal] %s\n' "$*"; }
fail() { printf '[rehearsal] FAILED: %s\n' "$*" >&2; exit 1; }
# up: whether the node answers. (A pipe into grep -q could fail under
# pipefail, curl dying of SIGPIPE when grep stops reading.)
up() { case $(curl -s -m 2 "$RPC/status" 2>/dev/null) in *latest_block_height*) return 0 ;; esac; return 1; }

if curl -s -m 2 "$RPC/status" >/dev/null 2>&1; then
  fail "something already answers on $RPC; stop it or set WARREN_REHEARSAL_RPC_PORT"
fi
DIR=$(mktemp -d "${TMPDIR:-/tmp}/warren-rehearsal-XXXXXX")
mkdir -p "$DIR/gnohome" "$DIR/keys"
NODE=
cleanup() {
  if [ -n "$NODE" ]; then kill "$NODE" 2>/dev/null || true; wait "$NODE" 2>/dev/null || true; fi
  if [ "${WARREN_REHEARSAL_KEEP:-}" = 1 ]; then say "kept $DIR"; else rm -rf "$DIR"; fi
}
trap cleanup EXIT

# gnodev from a directory outside the repository, so that it preloads none
# of Warren's packages (tools/launch.sh, "Local").
(cd "$DIR" && exec "$GNODEV" local -no-watch -node-rpc-listener "127.0.0.1:$RPC_PORT" -web-listener "127.0.0.1:$WEB_PORT" \
  -home "$DIR/gnohome" -paths "$EXAMPLES" > "$DIR/gnodev.log" 2>&1) &
NODE=$!
printf '%s\n\n\n' "$TEST1_MNEMONIC" | "$GNOKEY" add --recover -insecure-password-stdin -force -home "$DIR/keys" test1 >/dev/null 2>&1
: > "$DIR/keys/launch.pass"
for _ in $(seq 1 180); do
  up && break
  kill -0 "$NODE" 2>/dev/null || { tail -20 "$DIR/gnodev.log"; fail "gnodev exited"; }
  sleep 0.5
done
up || fail "gnodev did not come up on $RPC"
say "gnodev up on $RPC (pid $NODE), files in $DIR"

RUN=0
# launch [KILL_AFTER_TXS]: run tools/launch.sh into $DIR/runN.log; with a
# number, stop it (SIGTERM to its whole process group) as soon as its log
# shows that many transactions done.
launch() {
  RUN=$(( RUN + 1 ))
  local log=$DIR/run$RUN.log pid rc=0
  set -m
  env WARREN_RPC="$RPC" WARREN_WEB="http://127.0.0.1:$WEB_PORT" WARREN_PASSFILE="$DIR/keys/launch.pass" GNOKEY="$GNOKEY" \
    bash "$REPO/tools/launch.sh" -n local -k test1 -H "$DIR/keys" -T > "$log" 2>&1 &
  pid=$!
  set +m
  if [ -n "${1:-}" ]; then
    while kill -0 "$pid" 2>/dev/null; do
      if [ "$(grep -c '^   ok: gas used' "$log")" -ge "$1" ]; then
        kill -TERM -- "-$pid" 2>/dev/null || true
        break
      fi
      sleep 0.05
    done
  fi
  # (the shell's "Terminated" notice for the stopped run goes nowhere)
  { wait "$pid" || rc=$?; } 2>/dev/null
  TXS=$(grep -c '^   ok: gas used' "$log" || true)
  say "run $RUN: exit status $rc, $TXS transactions$( [ -n "${1:-}" ] && echo ", stopped after $1"); last steps:"
  grep -E '^[0-9TZ:-]+ == |^== ' "$log" | tail -3 | sed 's/^/[rehearsal]     /'
  LAST_RC=$rc
}

total=0
if [ -n "$STRAIGHT" ]; then
  launch;     [ "$LAST_RC" = 0 ] || fail "run 1 failed: $DIR/run1.log"; [ "$TXS" = 29 ] || fail "run 1 sent $TXS transactions, not 29"
  launch;     [ "$LAST_RC" = 0 ] || fail "run 2 failed"; [ "$TXS" = 0 ] || fail "run 2 sent $TXS transactions, not 0"
  total=29
else
  launch 5;   total=$(( total + TXS )); [ "$LAST_RC" != 0 ] || fail "run 1 finished before it was stopped"
  # Run 2 submits the other 9 packages and closes the Threshold.
  launch 10;  total=$(( total + TXS ))
  grep -q 'SetOpen(threshold, false)' "$DIR/run2.log" || fail "run 2 was stopped before closing the Threshold"
  # Run 3: SetPolicy, Propose(accept), Propose(list commons), Propose(list library).
  launch 4;   total=$(( total + TXS ))
  grep -q 'Propose(list, library)' "$DIR/run3.log" || fail "run 3 was stopped before the council listed the library"
  launch;     total=$(( total + TXS )); [ "$LAST_RC" = 0 ] || fail "run 4 failed: $DIR/run4.log"
  launch;     [ "$LAST_RC" = 0 ] || fail "run 5 failed"; [ "$TXS" = 0 ] || fail "run 5 sent $TXS transactions, not 0"
  [ "$total" = 29 ] || fail "the runs sent $total transactions in all, not 29"
fi
# Each transaction, named by the step that sent it (the last "==" line
# before its "ok:" line).
dups=$(cat "$DIR"/run*.log | awk '/ == |^== /{step=$0; sub(/^.*== /, "", step)} /^   ok: gas used/{print step}' | sort | uniq -d)
[ -z "$dups" ] || fail "sent twice: $dups"
say "$total transactions in all, none twice; the last run sent none"

# The end state.
q() { "$GNOKEY" query vm/qeval_json -data "$NS/$1" -remote "$RPC" | sed -n 's/^data: //p' | jq -r '.results[0].V.value // empty'; }
W=$(q 'world/v1.WorldJSON()')
got=$(jq -r '"\(.spawn) \(.policy) \(.offeredPolicy) \(.admin) \(.rooms)"' <<<"$W")
want="$NS/rooms/commons/v1 $NS/stewards/v1  $TEST1 6"
[ "$got" = "$want" ] || fail "WorldJSON: got \"$got\", want \"$want\""
expect="threshold listed closed 0,0 north:commons,east:library,west:tinker,south:portalhall
commons listed closed 0,-1 south:threshold
library listed closed 1,0 west:threshold,up:observatory
tinker listed closed -1,0 east:threshold
observatory listed closed 1,-1 down:library
portalhall listed open 0,1 north:threshold"
got=$(for r in threshold commons library tinker observatory portalhall; do
  q "world/v1.RoomJSON(\"$r\")" | jq -r --arg o "$TEST1" '
    "\(.slug) \(if .listed then "listed" else "unlisted" end) \(if .open then "open" else "closed" end) \(.x),\(.y) \([.exits[] | "\(.dir):\(.slug)"] | join(","))\(if .owner != $o then " owner " + .owner else "" end)"'
done)
[ "$got" = "$expect" ] || fail "the rooms are not as the launch leaves them:
$(diff <(echo "$expect") <(echo "$got"))"
acts=""
n=$(q 'stewards/v1.itoa(nacts)')
i=$(( n - 1 ))
while [ "$i" -ge 0 ]; do
  acts="$(q "stewards/v1.acts[$i]" | cut -d "$(printf '\037')" -f3,5 | tr '\037' ' ') / $acts"
  i=$(( i - 1 ))
done
[ "$acts" = "accept  / list commons / list library / list tinker / list observatory / list portalhall / spawn commons / " ] ||
  fail "the council's record is: $acts"
# The front page: drawn from the world (its first Play link is the spawn's
# ghost page), and within the 32,000 bytes it keeps to.
page=$("$GNOKEY" query vm/qrender -data "$NS/home:" -remote "$RPC" | sed '1,/^data: /{/^data: /!d;}' | sed '1s/^data: //') ||
  fail "cannot read the front page ($NS/home)"
case $page in "# Warren"*) ;; *) fail "the front page ($NS/home) does not begin with its title: $(printf '%s' "$page" | awk 'NR <= 3')" ;; esac
case $page in *"/r/nym-warren001/world/v1:ghost/commons)"*) ;; *) fail "the front page does not lead to the commons' ghost page" ;; esac
[ "${#page}" -le 32000 ] || fail "the front page is ${#page} bytes, over its 32,000"
say "end state as expected: spawn commons, the stewards govern, rooms, exits and map as listed above; the council's record: $acts; the front page ${#page} bytes"
say "OK"
