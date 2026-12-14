#!/usr/bin/env bash
# Launch the Warren on a gno.land network, from nothing to a world governed
# by its stewards. Safe to run again, and to stop at any point: every step
# reads the chain first and skips what is already done, so a run picks up
# where the last one stopped, and a run on a finished launch sends nothing.
#
# usage: tools/launch.sh [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T]
#
#   1. the namespace and the money. nym-warren001 must be the key's: if
#      nobody holds it, the key registers it (r/sys/namereg/v0.Register,
#      free on Onyx and mainnet when this was written); if another address
#      does, the run stops. On a local chain this is skipped unless
#      WARREN_REGISTER_NAME=1: a gnodev loads the registry on the first
#      query to it and replays the whole chain, and does not enforce
#      namespaces anyway. Then, before the first package is submitted, the
#      key must hold WARREN_MIN_BALANCE (ugnot; default 45 GNOT on Onyx and
#      mainnet, none on a local chain): Onyx took 36.21 GNOT of deposits for
#      the 13 packages, 2.24 for the calls (2.42 on gnodev in today's order,
#      where the council records the listings and the spawn) and about 1.8
#      in fees. A network
#      that parks packages takes each one's deposit from its creator only
#      when it enables it, so the balance is checked again while waiting,
#      with a warning when it is below what is still to be charged.
#   2. the packages (tools/deploy.sh), in dependency order: p/kit,
#      p/grammar, p/scene, p/templates, p/mapsvg, p/kittest, r/world,
#      r/stewards and the launch rooms r/rooms/{commons,library,tinker,
#      observatory,portalhall}. All 13 are submitted at once, and parked ones
#      are never resubmitted. As soon as the world is live, its admin closes
#      the Threshold (the world creates it, its first spawn, open, and
#      builders open their portals in the portal hall instead): while it is
#      open anyone can dig an exit from it into a room of theirs. Then the
#      run waits for the rest. The deploying key becomes the world's admin
#      and the Threshold's owner, the first steward and the owner of every
#      launch room (each registers itself, unlisted, in its init). deploy.sh
#      refuses a package that is already there but was submitted by another
#      key. Never spike/, attacks/ or fixtures/.
#   3. governance, first: the admin offers it to the stewards
#      (world.SetPolicy(stewards)), and the steward accepts it
#      (stewards.Propose("accept", "", reason); with the council's threshold
#      of 1 a proposal executes at once). From then on only the council can
#      list, unlist or move the spawn.
#   4. the council lists the five launch rooms, each with the reason it is
#      recorded with: stewards.Propose("list", <room>, reason). A room must
#      be listed before anyone can dig a way into it.
#   5. as the rooms' owner, dig the launch layout, both ways
#
#                        commons
#                          n|s
#        tinker --w/e-- THRESHOLD --e/w-- library --u/d-- observatory
#                          s|n
#                       portalhall (open: one portal per builder)
#
#      and then open the portal hall to builders (not before: a builder's
#      portal could take the exit the launch digs to the Threshold).
#   6. the council makes the commons the spawn (Propose("spawn", "commons",
#      reason)): newcomers arrive there beside the Warden, home leads there,
#      and the home page opens on its picture. The Threshold stays the
#      crossroads at the heart of the map, closed to builders' digs. This is
#      the launch's last act, and the mark that it is finished.
#
# So the council's record (its page on gnoweb) shows it accepting
# governance, listing the five rooms and setting the spawn, each with its
# reason. The world ends as it did when the admin listed the rooms and set
# the spawn itself: the same spawn, listed rooms, exits, map, open rooms and
# policy. Compared on gnodev and on a gno v1.8.1 chain that parks packages:
# WorldJSON, every launch room's RoomJSON and MapSVG came out the same, byte
# for byte; only the order of the world's changelog differs (the policy
# entries now come before the listings, and Spawn is last).
# tools/ci/rehearse-launch.sh checks the end state on every CI run.
#
# On an empty chain the first run sends 28 transactions: 13 addpkg,
# SetOpen(threshold, false), SetPolicy, Propose(accept), 5 Propose(list),
# 5 Dig (each both ways), SetOpen(portalhall, true) and Propose(spawn); 29
# where it registers the namespace. A second run sends none.
#
# Once the launch is finished (the stewards govern and a spawn has been set
# through them), a run only checks and reports: it never lists a room the
# council unlisted, never digs again a way its owner closed, never reopens a
# portal hall its owner closed, and never moves a spawn the council moved.
# The one thing it still does is close the Threshold, which the Threshold's
# owner (the admin) may do under any governance.
#
# Unattended. On Onyx and mainnet the wait for the network's approver can
# take hours or days (deploy.sh waits up to four days, and logs every change
# with the time). A run that fails for a reason that running again may cure
# (a node that did not answer, a transaction that failed) is run again
# after WARREN_RETRY_SLEEP seconds (default 300), up to WARREN_ATTEMPTS runs
# in all (default 50 on Onyx and mainnet, 1 on a local chain). A run
# stopped for a person to decide (exit status 3: someone else's namespace
# or package, too little money, a package an approver rejected) is not.
# To leave it running:
#   nohup tools/launch.sh -n mainnet >> launch.log 2>&1 &
# kill <its pid> stops it and everything it started (deploy.sh, gnokey);
# running it again picks up where it stopped.
#
# Local: start gnodev from a directory outside the repository (so that it
# preloads none of Warren's packages) with
#   -paths gno.land/p/nt/avl/v0,gno.land/p/nt/seqid/v0,gno.land/p/nt/ufmt/v0,gno.land/p/nt/mux/v0,gno.land/p/nt/testutils/v0,gno.land/p/nt/markdown/foreign/v0,gno.land/p/moul/txlink/v0
# (the example packages Warren imports), and fund the key from test1. For
# other ports than 26657 and 8888 set WARREN_RPC and WARREN_WEB.
#
# -T deploys the packages without their *_test.gno and *_filetest.gno files
# (about a third less gas; the same deposit; gnoweb then shows no tests). The key's password is
# read from WARREN_PASSFILE (default ~/.warren/<net>-dev.pass); see
# tools/chain.sh and tools/deploy.sh for the other settings.
set -euo pipefail

ARGS=("$@")
NET=onyx
KEY=warren-dev
KEYHOME=
STRIP=
usage() { echo "usage: $0 [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T]" >&2; exit 2; }
while getopts "n:k:H:T" opt; do
  case $opt in
    n) NET=$OPTARG ;;
    k) KEY=$OPTARG ;;
    H) KEYHOME=$OPTARG ;;
    T) STRIP=-T ;;
    *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -eq 0 ] || usage

TOOLS=$(cd "$(dirname "$0")" && pwd)
GNO=$(cd "$TOOLS/../gno" && pwd)
# shellcheck source=chain.sh
. "$TOOLS/chain.sh"
chain_init

# The run itself goes in a process group of its own (set -m), so that
# stopping this script (kill, Ctrl-C, a closed terminal) stops the run and
# whatever it is running (deploy.sh, gnokey), and nothing of it carries on
# unseen. A run that fails for a reason that running again may cure (exit
# status 1) is run again.
if [ -z "${WARREN_LAUNCH_ATTEMPT:-}" ]; then
  if [ "$NET" = local ]; then ATTEMPTS=${WARREN_ATTEMPTS:-1}; else ATTEMPTS=${WARREN_ATTEMPTS:-50}; fi
  RETRY_SLEEP=${WARREN_RETRY_SLEEP:-300}
  n=1
  while :; do
    set -m
    WARREN_LAUNCH_ATTEMPT=$n bash "$0" ${ARGS[@]+"${ARGS[@]}"} &
    child=$!
    set +m
    trap 'kill -TERM -- "-$child" 2>/dev/null || true; wait "$child" 2>/dev/null; exit 143' TERM INT HUP
    rc=0
    wait "$child" || rc=$?
    trap - TERM INT HUP
    case $rc in 0|2|3) exit "$rc" ;; esac
    if [ "$n" -ge "$ATTEMPTS" ]; then
      [ "$ATTEMPTS" = 1 ] || tlog "giving up after $n runs (exit status $rc)"
      exit "$rc"
    fi
    tlog "run $n failed (exit status $rc); running again in ${RETRY_SLEEP}s ($(( n + 1 )) of $ATTEMPTS)"
    sleep "$RETRY_SLEEP"
    n=$(( n + 1 ))
  done
fi

NAME=nym-warren001
NS=gno.land/r/$NAME
WORLD=$NS/world/v1
STEWARDS=$NS/stewards/v1
COMMONS=$NS/rooms/commons/v1
ROOMS="commons library tinker observatory portalhall"
REGISTRY=gno.land/r/sys/namereg/v0

# The world and what it imports, then the rest, in the order they are
# submitted.
PKGS="p/$NAME/kit/v1 p/$NAME/grammar/v1 p/$NAME/scene/v1 p/$NAME/templates/v1
p/$NAME/mapsvg/v1 p/$NAME/kittest/v1 r/$NAME/world/v1 r/$NAME/stewards/v1"
for r in $ROOMS; do PKGS="$PKGS r/$NAME/rooms/$r/v1"; done

# The reasons the council's acts are recorded with (at most 200 bytes each).
# What they say of each room was checked in its code: none has a package
# variable, an exported function or a handler that does not begin with
# kit.Check.
reason() {
  case $1 in
    accept) echo "Launch: the stewards take up the governance the world's admin offered." ;;
    commons) echo "Launch room, code read in full: it keeps nothing in its own realm (a player's place in a talk is in their flags), exports nothing, and its handler starts with kit.Check." ;;
    library) echo "Launch room, code read in full: built from templates, it keeps nothing in its own realm (each reader's progress is in their flags), exports nothing; both its funcs start with kit.Check." ;;
    tinker) echo "Launch room, code read in full: it keeps nothing in its own realm (the wheel is scene state the world keeps), exports nothing; its describe func and handler start with kit.Check." ;;
    observatory) echo "Launch room, code read in full: it keeps nothing in its own realm (each player's telescope code comes from templates.Code), exports nothing; both its funcs start with kit.Check." ;;
    portalhall) echo "Launch room, code read in full: only words, no state of its own, exports nothing, and its handler starts with kit.Check. Its owner opens it to builders once the launch has dug it in." ;;
    spawn) echo "Launch: newcomers arrive in the Commons, beside the Warden, who answers their questions. The Threshold stays the crossroads at the heart of the map, closed to builders' digs." ;;
  esac
}

# deploy FLAGS... -- PKG...: tools/deploy.sh, as KEY; its exit status is ours.
deploy() {
  local flags=() dirs=() p
  while [ "$1" != -- ]; do flags+=("$1"); shift; done
  shift
  for p in "$@"; do
    case /$p/ in */spike/*|*/attacks/*|*/fixtures/*) die "refusing to deploy $p" ;; esac
    dirs+=("$GNO/$p")
  done
  WARREN_PASSFILE=$PASSFILE GNOKEY=$GNOKEY "$TOOLS/deploy.sh" -n "$NET" -k "$KEY" ${KEYHOME:+-H "$KEYHOME"} $STRIP \
    ${flags[@]+"${flags[@]}"} "${dirs[@]}" || exit $?
}

world()  { qeval "$WORLD" "WorldJSON()"; }
room()   { qeval "$WORLD" "RoomJSON(\"$1\")"; }
call()   { # call KIND PKG FUNC ARGS...: a MsgCall through tx (simulated first)
  local kind=$1 pkg=$2 fn=$3; shift 3
  local args=() a
  for a in "$@"; do args+=(-args "$a"); done
  tx "$kind" auto call -pkgpath "$pkg" -func "$fn" ${args[@]+"${args[@]}"}
}
# propose KIND TARGET: a proposal of the launch key, with its reason. With
# the council's threshold of 1 it is done before the call returns.
propose() {
  local why=$1
  [ "$1" != list ] || why=$2
  call "propose $1 $2" "$STEWARDS" Propose "$1" "$2" "$(reason "$why")"
}

# council_ready: the launch key is a steward and one approval is enough, so
# that each proposal of the launch executes in its own transaction.
council_ready() {
  local member th
  member=$(qbool "$STEWARDS" "has(members, address(\"$ADDR\"))") || die "cannot read the council from $RPC"
  th=$(qeval "$STEWARDS" "itoa(threshold)") || die "cannot read the council's threshold from $RPC"
  [ "$member" = true ] || halt "$KEY ($ADDR) is not a steward of $STEWARDS, so the launch cannot propose; a steward can (see $WEB/r/$NAME/stewards/v1)"
  [ "$th" = 1 ] || halt "the council needs $th approvals for an act, so the launch's proposals would wait for other stewards; propose and approve by hand (see $WEB/r/$NAME/stewards/v1)"
}

# council_spawned: whether the council has ever set the spawn, among the
# acts it keeps (the last 32).
council_spawned() {
  local n i e
  n=$(qeval "$STEWARDS" "itoa(nacts)") || die "cannot read the council's acts from $RPC"
  [ "$n" -le 32 ] || n=32
  i=0
  while [ "$i" -lt "$n" ]; do
    e=$(qeval "$STEWARDS" "acts[$i]") || die "cannot read the council's acts from $RPC"
    [ "$(printf '%s' "$e" | cut -d "$(printf '\037')" -f3)" = spawn ] && return 0
    i=$(( i + 1 ))
  done
  return 1
}

log "# Warren launch on $NET as $KEY ($ADDR)${WARREN_LAUNCH_ATTEMPT:+, run $WARREN_LAUNCH_ATTEMPT}"
tlog "started"
log ""
log "## 1. namespace and balance"

# The namespace: who holds nym-warren001 here.
REGISTER=
if [ "${WARREN_REGISTER_NAME:-$([ "$NET" = local ] && echo 0 || echo 1)}" != 1 ]; then
  log "-- namespace: not checked on a local chain (WARREN_REGISTER_NAME=1 checks it): a gnodev loads the name registry when first asked, and replays the chain"
else
  rc=0
  page=$(query vm/qrender "$REGISTRY:$NAME") || rc=$?
  case $rc in
    0) ;;
    1) [ "$NET" = local ] || halt "$RPC has no name registry at $REGISTRY"
       log "-- namespace: this chain has no name registry ($REGISTRY); nothing to register" ;;
    *) die "cannot read the name registry from $RPC" ;;
  esac
  if [ "$rc" = 0 ]; then
    holder=$(printf '%s\n' "$page" | sed -nE 's/^Address: (g1[a-z0-9]+).*/\1/p' | head -1)
    if [ "$holder" = "$ADDR" ]; then
      log "-- namespace $NAME: held by $KEY"
    elif [ -n "$holder" ]; then
      halt "the namespace $NAME is held by $holder, not by $KEY ($ADDR): nothing can be deployed under it with this key"
    elif printf '%s\n' "$page" | grep -q "previous name of"; then
      halt "$NAME is a previous name of another account ($(printf '%s\n' "$page" | grep -o '/u/[a-z0-9_-]*' | head -1)) and cannot be registered"
    elif ! printf '%s\n' "$page" | grep -q "^# User not found"; then
      die "cannot tell who holds $NAME from the registry's answer: $(printf '%s' "$page" | head -3)"
    else
      taken=$(qbool gno.land/r/sys/users "IsNameTaken(\"$NAME\")") || die "cannot ask $RPC whether $NAME is taken"
      [ "$taken" = false ] || halt "$NAME was registered once (to an account since deleted, or renamed) and cannot be registered again"
      mine=$(query vm/qrender "$REGISTRY:$ADDR") || die "cannot read $ADDR's name from the registry"
      # shellcheck disable=SC2016 # the backquotes are the page's
      mine=$(printf '%s\n' "$mine" | sed -nE 's/^# User - `([^`]+)`.*/\1/p' | head -1)
      [ -z "$mine" ] || halt "$KEY ($ADDR) already holds the name $mine, and an address holds one name (r/sys/users): register $NAME with the key that is to deploy, or deploy under $mine"
      price=$(query vm/qrender "$REGISTRY:") || die "cannot read the registration price from $RPC"
      price=$(printf '%s\n' "$price" | sed -nE 's/^Registration price: .*\(([0-9]+)ugnot\).*/\1/p' | head -1)
      [ "${price:-x}" = 0 ] || halt "registering $NAME costs ${price:-an unknown amount of }ugnot; this script sends no coins: register it by hand (gnokey maketx call -pkgpath $REGISTRY -func Register -args $NAME -send <price>ugnot ...) and run again"
      log "-- namespace $NAME: nobody holds it; $KEY registers it below, once the balance is checked"
      REGISTER=1
    fi
  fi
fi

# The money, before the first package is submitted.
if [ "$NET" = local ]; then MIN=${WARREN_MIN_BALANCE:-0}; else MIN=${WARREN_MIN_BALANCE:-45000000}; fi
bal=$(balance) || die "cannot read the balance of $ADDR from $RPC"
present=0 absent=0 owed=$CALLS_DEPOSIT
for p in $PKGS; do
  st=$(pkg_status "gno.land/$p") || st=
  case $st in
    absent) absent=$(( absent + 1 )) ;;
    live|inert) present=$(( present + 1 )) ;;
    *) die "cannot read the status of gno.land/$p from $RPC" ;;
  esac
  [ "$st" = live ] || owed=$(( owed + $(deposit_of "gno.land/$p") ))
done
log "-- $KEY holds $(gnot "$bal") GNOT; of the 13 packages, $present are on chain and $absent are not"
if [ "$absent" -gt 0 ] && [ "$present" = 0 ]; then
  [ "$bal" -ge "$MIN" ] || halt "$KEY ($ADDR) holds $(gnot "$bal") GNOT; the launch needs at least $(gnot "$MIN") GNOT (WARREN_MIN_BALANCE, in ugnot) before its first package: on Onyx it took 36.21 GNOT of deposits, 2.24 for the calls (about 2.42 in today's order) and about 1.8 in fees. Fund the key and run again."
  [ "$MIN" = 0 ] || log "-- that is at least the $(gnot "$MIN") GNOT the launch asks for before submitting"
elif [ "$absent" -gt 0 ] && [ "$bal" -lt $(( owed * 125 / 100 )) ]; then
  tlog "!! WARNING: $(gnot "$bal") GNOT is less than the deposits still to be charged, $(gnot $(( owed * 125 / 100 ))) GNOT with 25% headroom (measured on Onyx); continuing, as this launch is under way"
fi

if [ -n "$REGISTER" ]; then
  tlog "== Register($NAME) in $REGISTRY"
  call "register $NAME" "$REGISTRY" Register "$NAME" || die "registering $NAME"
  rc=0
  page=$(query vm/qrender "$REGISTRY:$NAME") || rc=$?
  if [ "$rc" != 0 ] || ! printf '%s\n' "$page" | grep -q "^Address: $ADDR"; then
    die "$NAME does not resolve to $ADDR after registering it"
  fi
fi

log ""
log "## 2. packages"
# shellcheck disable=SC2086 # word splitting is the point
deploy -s -- $PKGS
# shellcheck disable=SC2086
WARREN_DEPOSIT_EXTRA=$CALLS_DEPOSIT deploy -w -u "$WORLD" -- $PKGS

W=$(world) || die "cannot read WorldJSON from $WORLD"
[ -n "$W" ] || die "WorldJSON returned nothing: is $WORLD live?"
admin=$(jq -r .admin <<<"$W")
policy=$(jq -r .policy <<<"$W")
if [ -n "$policy" ] && [ "$policy" != "$STEWARDS" ]; then
  halt "the world is governed by $policy, not by $STEWARDS; this script will not touch it"
fi
T=$(room threshold) || die "cannot read the Threshold from $RPC"
[ "$(jq -r .owner <<<"$T")" = "$ADDR" ] || halt "the Threshold is owned by $(jq -r .owner <<<"$T"), not by $KEY ($ADDR)"
THRESHOLD=$(jq -r .path <<<"$T")
if [ "$(jq -r .open <<<"$T")" = true ]; then
  tlog "== SetOpen(threshold, false): builders open portals in the portal hall"
  call "close threshold" "$WORLD" SetOpen threshold false || die "closing the Threshold"
else
  log "-- threshold: closed"
fi

# shellcheck disable=SC2086
WARREN_DEPOSIT_EXTRA=$CALLS_DEPOSIT deploy -w -- $PKGS

W=$(world) || die "cannot read WorldJSON from $WORLD"
policy=$(jq -r .policy <<<"$W"); offered=$(jq -r .offeredPolicy <<<"$W"); spawn=$(jq -r .spawn <<<"$W")
if [ -z "$policy" ] && [ "$admin" != "$ADDR" ]; then
  halt "the world's admin is $admin, not $KEY ($ADDR)"
fi
for r in $ROOMS; do
  J=$(room "$r") || die "cannot read room $r from $RPC"
  [ "$J" != null ] || die "room $r is not registered: did $NS/rooms/$r/v1's init run?"
  path=$(jq -r .path <<<"$J"); owner=$(jq -r .owner <<<"$J")
  [ "$path" = "$NS/rooms/$r/v1" ] || halt "slug $r names $path, not $NS/rooms/$r/v1"
  [ "$owner" = "$ADDR" ] || halt "$r is owned by $owner, not by $KEY ($ADDR)"
done

# Finished: the stewards govern and have set the spawn (the launch's last
# act). The spawn is the Threshold until someone moves it, so a spawn
# elsewhere under the stewards is enough; one back on the Threshold is
# looked up in the council's record.
FINISHED=
if [ "$policy" = "$STEWARDS" ]; then
  if [ "$spawn" != "$THRESHOLD" ] || council_spawned; then FINISHED=1; fi
fi

log ""
if [ -n "$FINISHED" ]; then
  log "## 3. governance (the launch is finished: from here on this run only checks and reports)"
else
  log "## 3. governance"
fi
if [ "$policy" = "$STEWARDS" ]; then
  log "-- the stewards govern"
else
  # The stewards' first steward is whoever submitted the realm (deploy.sh
  # checked it is KEY); offering governance to a council KEY is not on
  # would hand the world away.
  [ "$(pkg_creator "$STEWARDS")" = "$ADDR" ] || halt "$STEWARDS was not submitted by $KEY ($ADDR); not offering it governance"
  council_ready
  if [ "$offered" = "$STEWARDS" ]; then
    log "-- governance already offered to $STEWARDS"
  else
    tlog "== SetPolicy($STEWARDS) as the admin (an offer)"
    call "offer governance" "$WORLD" SetPolicy "$STEWARDS" || die "offering governance"
  fi
  tlog "== the steward accepts: Propose(accept)"
  propose accept "" || die "accepting governance"
  [ "$(world | jq -r .policy)" = "$STEWARDS" ] || die "the world's policy is not $STEWARDS after accepting"
  policy=$STEWARDS
fi

log ""
log "## 4. rooms, listed by the stewards"
ready=
for r in $ROOMS; do
  if [ "$(room "$r" | jq -r .listed)" = true ]; then
    log "-- $r: listed"
  elif [ -n "$FINISHED" ]; then
    log "!! $r is unlisted, and the launch is finished: listing it again is the council's decision (Propose list $r), not this script's"
  else
    [ -n "$ready" ] || { council_ready; ready=1; }
    tlog "== Propose(list, $r)"
    propose list "$r" || die "listing $r"
    [ "$(room "$r" | jq -r .listed)" = true ] || die "$r is not listed after the council's proposal"
  fi
done

# exit FROM DIR: the slug FROM's exit DIR leads to, or "".
exit_to() { room "$1" | jq -r --arg d "$2" '[.exits[] | select(.dir == $d) | .slug][0] // ""'; }

# dig FROM DIR TO BACK: make FROM -DIR-> TO and TO -BACK-> FROM, whichever
# of the two is missing, in one transaction when both are.
dig() {
  local from=$1 dir=$2 to=$3 back=$4 fwd bwd
  fwd=$(exit_to "$from" "$dir"); bwd=$(exit_to "$to" "$back")
  [ -z "$fwd" ] || [ "$fwd" = "$to" ] ||
    halt "$from's exit $dir leads to $fwd, not $to; if a stranger dug it, $from's owner can close it with Undig($from, $dir)"
  [ -z "$bwd" ] || [ "$bwd" = "$from" ] || halt "$to's exit $back leads to $bwd, not $from"
  if [ -n "$fwd" ] && [ -n "$bwd" ]; then
    log "-- $from $dir <-> $to $back: dug"
  elif [ -n "$FINISHED" ]; then
    log "!! $from $dir <-> $to $back is not whole (${fwd:-no way there}, ${bwd:-no way back}), and the launch is finished: its owner closed it, so this script leaves it"
  elif [ -z "$fwd" ] && [ -z "$bwd" ]; then
    tlog "== Dig($from, $dir, $to, $back)"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "$back" || die "digging $from $dir"
  elif [ -z "$fwd" ]; then
    tlog "== Dig($from, $dir, $to) (the way back exists)"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "" || die "digging $from $dir"
  else
    tlog "== Dig($to, $back, $from) (the way there exists)"
    call "dig $to $back" "$WORLD" Dig "$to" "$back" "$from" "" || die "digging $to $back"
  fi
}

log ""
log "## 5. ways"
dig threshold north commons south
dig threshold east library west
dig threshold west tinker east
dig threshold south portalhall north
dig library up observatory down
# Exits on the Threshold that the launch did not dig: dug by strangers
# while it was open (or by its owner since).
room threshold | jq -r '.exits[] | select(.dir != "north" and .dir != "east" and .dir != "west" and .dir != "south") | "\(.dir) \(.slug)"' |
  while read -r d s; do
    log "!! threshold has an exit $d to $s that the launch did not dig; its owner can close it with Undig(threshold, $d)"
  done

if [ "$(room portalhall | jq -r .open)" = true ]; then
  log "-- portalhall: open"
elif [ -n "$FINISHED" ]; then
  log "!! portalhall is closed; its owner closed it after the launch, so this script leaves it closed"
else
  tlog "== SetOpen(portalhall, true)"
  call "open portalhall" "$WORLD" SetOpen portalhall true || die "opening the portal hall"
fi

log ""
log "## 6. spawn, set by the stewards"
# Newcomers arrive in the commons, beside the Warden, and home leads there.
spawn=$(world | jq -r .spawn)
if [ "$spawn" = "$COMMONS" ]; then
  log "-- spawn: commons"
elif [ -n "$FINISHED" ]; then
  log "!! the spawn is $spawn, not the commons, and the launch is finished: moving it is the council's decision (Propose spawn commons), not this script's"
else
  council_ready
  tlog "== Propose(spawn, commons): newcomers arrive beside the Warden"
  propose spawn commons || die "making the commons the spawn"
  [ "$(world | jq -r .spawn)" = "$COMMONS" ] || die "the spawn is not the commons after the council's proposal"
fi

log ""
tlog "## done"
world | jq -c '{spawn, policy, rooms, players, items, height}'
log "home: $WEB/r/$NAME/world/v1   stewards: $WEB/r/$NAME/stewards/v1"
