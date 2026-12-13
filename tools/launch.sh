#!/usr/bin/env bash
# Launch the Warren on a gno.land network, from nothing to a world governed
# by its stewards. Safe to run again: every step reads the chain first and
# skips what is already done; the first error stops the run.
#
# usage: tools/launch.sh [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T]
#
#   1. deploy (tools/deploy.sh) in dependency order: p/kit, p/grammar,
#      p/scene, p/templates, p/mapsvg, p/kittest and r/world; close the
#      Threshold (the world creates it, its first spawn, open, and builders
#      open their portals in the portal hall instead), before any stranger
#      can dig an exit from it; then r/stewards and the launch rooms
#      r/rooms/{commons,library,tinker,observatory,portalhall}. The
#      deploying key becomes the world's admin and the Threshold's owner, the
#      first steward and the owner of every launch room (each registers
#      itself in its init). deploy.sh refuses a package that is already there
#      but was submitted by another key. Never spike/, attacks/ or fixtures/.
#   2. as the admin: list every launch room that registered unlisted (a room
#      with code waits for review), dig the launch layout, both ways
#
#                        commons
#                          n|s
#        tinker --w/e-- THRESHOLD --e/w-- library --u/d-- observatory
#                          s|n
#                       portalhall (open: one portal per builder)
#
#      and open the portal hall to builders.
#   3. as the admin, make the commons the spawn (world.SetSpawn): newcomers
#      arrive there beside the Warden, home leads there, and the home page
#      opens on its picture. The Threshold stays the crossroads at the heart
#      of the map, closed to builders' digs.
#   4. hand governance to the stewards: the admin offers it
#      (world.SetPolicy(stewards)), and the steward accepts it
#      (stewards.Propose("accept", "", reason); with the council's threshold
#      of 1 the proposal executes at once). After this the admin can no
#      longer list, unlist or move the spawn; those are the stewards'
#      (Propose "list", "spawn").
#
# On an empty chain the first run sends 28 transactions: 13 addpkg,
# SetOpen(threshold, false), 5 SetListed, 5 Dig (each both ways),
# SetOpen(portalhall, true), SetSpawn(commons), SetPolicy and
# Propose(accept). A second run sends none.
#
# Once the stewards govern, a run only checks and reports: it never lists a
# room the council unlisted, never reopens a portal hall its owner closed,
# and never moves a spawn the council moved (it says so when the spawn is
# not the commons). The one thing it still does is close the Threshold,
# which the Threshold's owner (the admin) may do under any governance.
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

NS=gno.land/r/nym-warren001
WORLD=$NS/world/v1
STEWARDS=$NS/stewards/v1
ROOMS="commons library tinker observatory portalhall"

# The world and what it imports, then the rest.
CORE="p/nym-warren001/kit/v1 p/nym-warren001/grammar/v1 p/nym-warren001/scene/v1
p/nym-warren001/templates/v1 p/nym-warren001/mapsvg/v1 p/nym-warren001/kittest/v1
r/nym-warren001/world/v1"
REST="r/nym-warren001/stewards/v1"
for r in $ROOMS; do REST="$REST r/nym-warren001/rooms/$r/v1"; done

# deploy PKG...: tools/deploy.sh, as KEY.
deploy() {
  local dirs=() p
  for p in "$@"; do
    case /$p/ in */spike/*|*/attacks/*|*/fixtures/*) die "refusing to deploy $p" ;; esac
    dirs+=("$GNO/$p")
  done
  WARREN_PASSFILE=$PASSFILE GNOKEY=$GNOKEY "$TOOLS/deploy.sh" -n "$NET" -k "$KEY" ${KEYHOME:+-H "$KEYHOME"} $STRIP "${dirs[@]}"
}

world()  { qeval "$WORLD" "WorldJSON()"; }
room()   { qeval "$WORLD" "RoomJSON(\"$1\")"; }
call()   { # call KIND PKG FUNC ARGS...: a MsgCall through tx (simulated first)
  local kind=$1 pkg=$2 fn=$3; shift 3
  local args=() a
  for a in "$@"; do args+=(-args "$a"); done
  tx "$kind" auto call -pkgpath "$pkg" -func "$fn" ${args[@]+"${args[@]}"}
}

log "# Warren launch on $NET as $KEY ($ADDR)"
log ""
log "## 1. packages"
# shellcheck disable=SC2086 # word splitting is the point
deploy $CORE

W=$(world) || die "cannot read WorldJSON from $WORLD"
[ -n "$W" ] || die "WorldJSON returned nothing: is $WORLD deployed?"
admin=$(jq -r .admin <<<"$W")
policy=$(jq -r .policy <<<"$W")
if [ -n "$policy" ] && [ "$policy" != "$STEWARDS" ]; then
  die "the world is governed by $policy, not by $STEWARDS; this script will not touch it"
fi
T=$(room threshold)
[ "$(jq -r .owner <<<"$T")" = "$ADDR" ] || die "the Threshold is owned by $(jq -r .owner <<<"$T"), not by $KEY ($ADDR)"
if [ "$(jq -r .open <<<"$T")" = true ]; then
  log "== SetOpen(threshold, false): builders open portals in the portal hall"
  call "close threshold" "$WORLD" SetOpen threshold false || die "closing the Threshold"
else
  log "-- threshold: closed"
fi

# shellcheck disable=SC2086
deploy $REST

log ""
log "## 2. rooms (world admin $admin, policy ${policy:-none})"
if [ -z "$policy" ] && [ "$admin" != "$ADDR" ]; then
  die "the world's admin is $admin, not $KEY ($ADDR)"
fi

for r in $ROOMS; do
  J=$(room "$r")
  [ "$J" != null ] || die "room $r is not registered: did $NS/rooms/$r/v1's init run?"
  path=$(jq -r .path <<<"$J"); owner=$(jq -r .owner <<<"$J")
  [ "$path" = "$NS/rooms/$r/v1" ] || die "slug $r names $path, not $NS/rooms/$r/v1"
  [ "$owner" = "$ADDR" ] || die "$r is owned by $owner, not by $KEY ($ADDR)"
  if [ "$(jq -r .listed <<<"$J")" = true ]; then
    log "-- $r: listed"
  elif [ -z "$policy" ]; then
    log "== $r: SetListed($r, true) as the admin"
    call "list $r" "$WORLD" SetListed "$r" true || die "listing $r"
  else
    # The stewards govern: whether to list it again is theirs to decide.
    log "!! $r is unlisted, and the stewards govern: listing it is a proposal of theirs (Propose list $r), not this script's"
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
    die "$from's exit $dir leads to $fwd, not $to; if a stranger dug it, $from's owner can close it with Undig($from, $dir)"
  [ -z "$bwd" ] || [ "$bwd" = "$from" ] || die "$to's exit $back leads to $bwd, not $from"
  if [ -n "$fwd" ] && [ -n "$bwd" ]; then
    log "-- $from $dir <-> $to $back: dug"
  elif [ -z "$fwd" ] && [ -z "$bwd" ]; then
    log "== Dig($from, $dir, $to, $back)"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "$back" || die "digging $from $dir"
  elif [ -z "$fwd" ]; then
    log "== Dig($from, $dir, $to) (the way back exists)"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "" || die "digging $from $dir"
  else
    log "== Dig($to, $back, $from) (the way there exists)"
    call "dig $to $back" "$WORLD" Dig "$to" "$back" "$from" "" || die "digging $to $back"
  fi
}

log ""
log "## 3. ways"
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
elif [ "$policy" = "$STEWARDS" ]; then
  log "!! portalhall is closed; its owner closed it after the launch, so this script leaves it closed"
else
  log "== SetOpen(portalhall, true)"
  call "open portalhall" "$WORLD" SetOpen portalhall true || die "opening the portal hall"
fi

log ""
log "## 4. spawn"
# Newcomers arrive in the commons, beside the Warden, and home leads there.
# The admin sets it before handing governance on; afterwards it is the
# stewards' to move (Propose spawn), so a re-run only reports.
COMMONS=$NS/rooms/commons/v1
spawn=$(world | jq -r .spawn)
if [ "$spawn" = "$COMMONS" ]; then
  log "-- spawn: commons"
elif [ "$policy" = "$STEWARDS" ]; then
  log "!! the spawn is $spawn, not the commons, and the stewards govern: moving it is a proposal of theirs (Propose spawn commons), not this script's"
else
  log "== SetSpawn(commons) as the admin: newcomers arrive beside the Warden"
  call "set spawn" "$WORLD" SetSpawn commons || die "making the commons the spawn"
  [ "$(world | jq -r .spawn)" = "$COMMONS" ] || die "the spawn is not the commons after SetSpawn"
fi

log ""
log "## 5. governance"
W=$(world)
policy=$(jq -r .policy <<<"$W"); offered=$(jq -r .offeredPolicy <<<"$W")
if [ "$policy" = "$STEWARDS" ]; then
  log "-- the stewards govern"
else
  # The stewards' first steward is whoever submitted the realm (deploy.sh
  # checked it is KEY); offering governance to a council KEY is not on
  # would hand the world away.
  [ "$(pkg_creator "$STEWARDS")" = "$ADDR" ] || die "$STEWARDS was not submitted by $KEY ($ADDR); not offering it governance"
  if [ "$offered" = "$STEWARDS" ]; then
    log "-- governance already offered to $STEWARDS"
  else
    log "== SetPolicy($STEWARDS) as the admin (an offer)"
    call "offer governance" "$WORLD" SetPolicy "$STEWARDS" || die "offering governance"
  fi
  log "== the steward accepts: Propose(accept)"
  call "accept governance" "$STEWARDS" Propose accept "" \
    "Launch: the stewards take up the governance the world's admin offered." || die "accepting governance"
  [ "$(world | jq -r .policy)" = "$STEWARDS" ] || die "the world's policy is not $STEWARDS after accepting"
fi

log ""
log "## done"
world | jq -c '{spawn, policy, rooms, players, items, height}'
log "home: $WEB/r/nym-warren001/world/v1   stewards: $WEB/r/nym-warren001/stewards/v1"
