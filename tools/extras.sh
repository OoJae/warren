#!/usr/bin/env bash
# Deploy Warren's rooms beyond the launch, have the stewards list them, and
# dig them in. Run it after tools/launch.sh, with the launch key (it owns the
# Commons and the Portal Hall, and as their deployer it owns these rooms).
#
# usage: tools/extras.sh [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] group...
#
# Groups, in the order they should be placed:
#   weekly   p/window, and the Almanac, the Belfry and the Portal Hall's two
#            wings (docs/rooms-weekly.md). The wings take the hall's east and
#            west, and are dug before any other exit of the hall so that they
#            land in the cells beside it.
#   ai       the Lamp Door and the Lantern Hall, off the west wing; the Lamp
#            Door's way north (its gate, while the lamp burns) leads into the
#            Lantern Hall, and the Lantern Hall's gate north to the Observatory,
#            both one way. Needs weekly.
#   gallery  the Rogues' Gallery (checks/v1), off the east wing: a room whose
#            exhibits send replies the world refuses. Onyx and local only.
#            Needs weekly.
#   arc      the Lost Index (glass, archive, lightwell, bindery) and the
#            Keystone Vault (docs/arc.md). Needs weekly: the Glass Room's
#            portal from the hall is not a compass direction, and dug before
#            the wings it would take the west wing's cell.
#
# Every room is named by its package path, never by its slug: only the
# launch rooms' slugs are reserved, so another room may hold "almanac" first
# (docs/rooms-weekly.md, Placing them). Each step reads the chain first and
# does only what is missing, so a second run sends nothing. A room that is
# registered but owned by another key, an exit that leads somewhere else, or
# a world not governed by the stewards stops the run (exit 3).
#
# Each room with code registers unlisted, and the council lists it with a
# written reason (stewards.Propose("list", path, reason)); with the council's
# threshold of 1 the proposal executes in its own transaction. The reasons
# are kept on chain for good.
#
# Measured on Onyx on 14 December 2026, all four groups with test files:
# 42 transactions (13 addpkg, 12 listings, 15 digs, 2 opens), 27.84 GNOT:
# 21.21 GNOT of package deposits (charged when the approver enables each,
# the rooms' registration included), 5.07 GNOT for the digs (about 3.4 KB
# each), 0.51 GNOT for the listings and 1.05 GNOT in fees. A second run
# sent nothing.
#
# The key's password is read from WARREN_PASSFILE (default
# ~/.warren/<net>-dev.pass). See tools/chain.sh and tools/deploy.sh for the
# other settings.
set -euo pipefail

NET=onyx
KEY=warren-dev
KEYHOME=
STRIP=
usage() { echo "usage: $0 [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] weekly|ai|gallery|arc..." >&2; exit 2; }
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
[ $# -gt 0 ] || usage

TOOLS=$(cd "$(dirname "$0")" && pwd)
GNO=$(cd "$TOOLS/../gno" && pwd)
# shellcheck source=chain.sh
. "$TOOLS/chain.sh"
chain_init

NAME=nym-warren001
NS=gno.land/r/$NAME
PNS=gno.land/p/$NAME
WORLD=$NS/world/v1
STEWARDS=$NS/stewards/v1
ALMANAC=$NS/rooms/almanac/v1
BELFRY=$NS/rooms/belfry/v1
EASTWING=$NS/rooms/eastwing/v1
WESTWING=$NS/rooms/westwing/v1
LAMPDOOR=$NS/lampdoor/v1
LANTERNHALL=$NS/lanternhall/v1
GALLERY=$NS/checks/v1
OBSERVATORY=$NS/rooms/observatory/v1
GLASS=$NS/rooms/glass/v1
ARCHIVE=$NS/rooms/archive/v1
LIGHTWELL=$NS/rooms/lightwell/v1
BINDERY=$NS/rooms/bindery/v1
VAULT=$NS/rooms/vault/v1

for g in "$@"; do
  case $g in
    weekly|ai|arc) ;;
    gallery) [ "$NET" != mainnet ] || halt "the Rogues' Gallery is for Onyx and local chains only" ;;
    *) usage ;;
  esac
done

# The reasons the council records, each under the stewards' 200-byte limit.
reason() {
  case $1 in
    "$ALMANAC") echo "Code read in full: it keeps nothing in its own realm (a player's week, streak and grace are flags the world keeps), exports only a constant, and its handler starts with kit.Check." ;;
    "$BELFRY") echo "Code read in full: it keeps nothing in its own realm (a player's last week is a flag the world keeps), exports only a constant, and its handler starts with kit.Check." ;;
    "$EASTWING"|"$WESTWING") echo "Code read in full: only words and moves through its own exits, no state of its own, exports nothing, and its handler starts with kit.Check. Its owner opens it to builders once dug in." ;;
    "$LAMPDOOR") echo "Code read in full: a side room. A player marked [AI], a self-declaration, lights the lamp; others pass north while it burns. It keeps nothing in its own realm; kit.Check guards it." ;;
    "$LANTERNHALL") echo "Code read in full: seven players light seven lanterns within one watch and the gate opens for them. It keeps nothing in its own realm, and its handler starts with kit.Check." ;;
    "$GALLERY") echo "Code read in full: a demonstration of the world's checks. Every exhibit but one sends a reply the world refuses before applying any of it; the realm stores nothing." ;;
    "$GLASS") echo "Code read in full: a door for code readers; each player's two words come from their address, one half only in the handler. It keeps nothing in its own realm; kit.Check guards it." ;;
    "$ARCHIVE") echo "Code read in full: three questions for each star chart holder about the launch rooms' text. It keeps nothing in its own realm (answers are world flags); kit.Check guards it." ;;
    "$LIGHTWELL") echo "Code read in full: writes a page for a reader holding a card or shard and a lens or shard, each trusted by issuer path only. It keeps nothing in its own realm; kit.Check guards it." ;;
    "$BINDERY") echo "Code read in full: binds a Lightwell page into an index naming the issuer realm of each item held. It keeps nothing in its own realm, and its handler starts with kit.Check." ;;
    "$VAULT") echo "Code read in full: three seals count the distinct issuer realms of a player's items, one seal a command; seals 2 and 3 need realms outside this namespace. Keeps nothing of its own." ;;
    *) die "no reason written for $1" ;;
  esac
}

room() { qeval "$WORLD" "RoomJSON(\"$1\")"; }
call() { # call KIND PKG FUNC ARGS...: a MsgCall through tx (simulated first)
  local kind=$1 pkg=$2 fn=$3; shift 3
  local args=() a
  for a in "$@"; do args+=(-args "$a"); done
  tx "$kind" auto call -pkgpath "$pkg" -func "$fn" ${args[@]+"${args[@]}"}
}

# The world must be governed by the stewards, with the launch key a steward
# and one approval enough, so that each listing executes when proposed.
council_ready() {
  local policy member th
  policy=$(qeval "$WORLD" "WorldJSON()" | jq -r '.policy // empty') || die "cannot read the world from $RPC"
  [ "$policy" = "$STEWARDS" ] || halt "the world is governed by ${policy:-its admin}, not by $STEWARDS"
  member=$(qbool "$STEWARDS" "has(members, address(\"$ADDR\"))") || die "cannot read the council from $RPC"
  [ "$member" = true ] || halt "$KEY ($ADDR) is not a steward of $STEWARDS"
  th=$(qeval "$STEWARDS" "itoa(threshold)") || die "cannot read the council's threshold from $RPC"
  [ "$th" = 1 ] || halt "the council needs $th approvals for an act; propose and approve by hand"
}

# deploy PKG...: every package that is absent is submitted, then all are
# waited for (tools/deploy.sh; on Onyx and mainnet an approver enables each).
deploy() {
  local dirs=() p
  for p in "$@"; do dirs+=("$GNO/${p#gno.land/}"); done
  WARREN_PASSFILE=$PASSFILE GNOKEY=$GNOKEY "$TOOLS/deploy.sh" -n "$NET" -k "$KEY" ${KEYHOME:+-H "$KEYHOME"} $STRIP "${dirs[@]}" || exit $?
}

# mine PATH: the room is registered and owned by the launch key.
mine() {
  local j owner
  j=$(room "$1")
  [ "$j" != null ] && [ -n "$j" ] || halt "$1 is live but not registered as a room"
  owner=$(jq -r .owner <<<"$j")
  [ "$owner" = "$ADDR" ] || halt "$1 is owned by $owner, not by $KEY ($ADDR)"
}

# list PATH: the council lists the room, unless it is listed already.
list() {
  local why
  if [ "$(room "$1" | jq -r .listed)" = true ]; then log "-- $1: listed"; return; fi
  why=$(reason "$1")
  [ "${#why}" -le 200 ] || die "the reason for $1 is ${#why} bytes; the stewards take 200"
  tlog "== Propose(list, $1)"
  call "propose list $1" "$STEWARDS" Propose list "$1" "$why" || die "listing $1"
}

# exit_to REF DIR: the package path REF's exit DIR leads to, or "".
exit_to() { room "$1" | jq -r --arg d "$2" '[.exits[] | select(.dir == $d) | .to][0] // ""'; }
path_of() { room "$1" | jq -r .path; }

# dig FROM DIR TO BACK: FROM -DIR-> TO, and TO -BACK-> FROM unless BACK is
# "", whichever is missing. FROM and TO are slugs of launch rooms or paths.
dig() {
  local from=$1 dir=$2 to=$3 back=$4 fp tp fwd bwd
  fp=$(path_of "$from"); tp=$(path_of "$to")
  fwd=$(exit_to "$from" "$dir")
  [ -z "$fwd" ] || [ "$fwd" = "$tp" ] || halt "$from's exit $dir leads to $fwd, not $tp"
  bwd=
  if [ -n "$back" ]; then
    bwd=$(exit_to "$to" "$back")
    [ -z "$bwd" ] || [ "$bwd" = "$fp" ] || halt "$to's exit $back leads to $bwd, not $fp"
  fi
  if [ -n "$fwd" ] && { [ -z "$back" ] || [ -n "$bwd" ]; }; then
    log "-- $from $dir -> $to${back:+ (back: $back)}: dug"
  elif [ -z "$fwd" ] && [ -z "$bwd" ]; then
    tlog "== Dig($from, $dir, $to, ${back:-\"\"})"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "$back" || die "digging $from $dir"
  elif [ -z "$fwd" ]; then
    tlog "== Dig($from, $dir, $to) (the way back exists)"
    call "dig $from $dir" "$WORLD" Dig "$from" "$dir" "$to" "" || die "digging $from $dir"
  else
    tlog "== Dig($to, $back, $from) (the way there exists)"
    call "dig $to $back" "$WORLD" Dig "$to" "$back" "$from" "" || die "digging $to $back"
  fi
}

# open PATH: the owner opens the room to builders' portals.
open() {
  if [ "$(room "$1" | jq -r .open)" = true ]; then log "-- $1: open"; return; fi
  tlog "== SetOpen($1, true)"
  call "open $1" "$WORLD" SetOpen "$1" true || die "opening $1"
}

log "extras as $KEY ($ADDR) on $NET ($RPC): $*"
council_ready

for g in "$@"; do
  log ""
  log "## $g"
  case $g in
    weekly)
      deploy "$PNS/window/v1" "$BELFRY" "$ALMANAC" "$EASTWING" "$WESTWING"
      for r in "$ALMANAC" "$BELFRY" "$EASTWING" "$WESTWING"; do mine "$r"; done
      for r in "$ALMANAC" "$BELFRY" "$EASTWING" "$WESTWING"; do list "$r"; done
      dig portalhall east "$EASTWING" west
      dig portalhall west "$WESTWING" east
      open "$EASTWING"
      open "$WESTWING"
      dig commons west "$ALMANAC" east
      dig "$ALMANAC" up "$BELFRY" down
      ;;
    ai)
      [ "$(room "$WESTWING")" != null ] || halt "the west wing is not registered: place the weekly group first"
      deploy "$LAMPDOOR" "$LANTERNHALL"
      for r in "$LAMPDOOR" "$LANTERNHALL"; do mine "$r"; list "$r"; done
      dig "$WESTWING" lampdoor "$LAMPDOOR" out
      dig "$WESTWING" lanterns "$LANTERNHALL" out
      dig "$LAMPDOOR" north "$LANTERNHALL" ""
      dig "$LANTERNHALL" north "$OBSERVATORY" ""
      ;;
    arc)
      [ "$(room "$WESTWING")" != null ] && [ "$(room "$EASTWING")" != null ] || halt "the wings are not registered: place the weekly group first"
      deploy "$GLASS" "$ARCHIVE" "$LIGHTWELL" "$BINDERY" "$VAULT"
      for r in "$GLASS" "$ARCHIVE" "$LIGHTWELL" "$BINDERY" "$VAULT"; do mine "$r"; done
      for r in "$GLASS" "$ARCHIVE" "$LIGHTWELL" "$BINDERY" "$VAULT"; do list "$r"; done
      dig portalhall glass "$GLASS" out
      dig library down "$ARCHIVE" up
      dig "$ARCHIVE" north "$LIGHTWELL" south
      dig "$GLASS" north "$LIGHTWELL" glass
      dig "$LIGHTWELL" up "$BINDERY" down
      dig commons east "$VAULT" west
      ;;
    gallery)
      [ "$(room "$EASTWING")" != null ] || halt "the east wing is not registered: place the weekly group first"
      deploy "$GALLERY"
      mine "$GALLERY"
      list "$GALLERY"
      dig "$EASTWING" gallery "$GALLERY" out
      ;;
  esac
done

log ""
log "## placed"
for r in "$ALMANAC" "$BELFRY" "$EASTWING" "$WESTWING" "$LAMPDOOR" "$LANTERNHALL" "$GALLERY" "$GLASS" "$ARCHIVE" "$LIGHTWELL" "$BINDERY" "$VAULT"; do
  j=$(room "$r" 2>/dev/null || echo null)
  [ "$j" != null ] && [ -n "$j" ] || continue
  log "$(jq -r '"\(.slug) (\(.path)): listed \(.listed), open \(.open), exits \([.exits[].dir] | join(" "))"' <<<"$j")"
  log "   $WEB/r/$NAME/world/v1:ghost/$(jq -r .slug <<<"$j")"
done
