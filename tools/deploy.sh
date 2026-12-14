#!/usr/bin/env bash
# Deploy Warren package directories to a gno.land network: submit every
# package that is not there yet, in the order given, then wait until all of
# them are live. On Onyx and mainnet a new package is parked ("inert") until
# the network's package approver enables it, and a package can be submitted
# while its imports are still parked, so nothing waits between submissions.
# On a local gnodev a package is live in the block that adds it.
#
# usage: tools/deploy.sh [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] [-s | -w [-u paths]] <pkgdir>...
#
# -s submits only: what is absent is sent, and nothing is waited for.
# -w waits only: nothing is sent, and a package that is absent stops the run.
# -u (with -w) returns as soon as these module paths (comma-separated) are
#    live; the other packages are watched and logged meanwhile. One of the
#    others that is absent (rejected) is logged and does not stop this wait,
#    so that tools/launch.sh can close the Threshold the moment the world is
#    live; the wait for all of them, which follows, stops on it.
#
# -T leaves out *_test.gno and *_filetest.gno. gnokey uploads them and the
# chain parses them, which costs gas (measured on gnodev: scene 256.0M with
# them, 148.2M without), but they add nothing to the storage deposit; with them,
# gnoweb shows each package's tests next to its code.
#
# For each package (every status is read, and every creator checked, before
# anything is sent):
#   - live already: skipped (so a second run deploys nothing), but only if
#     KEY submitted it: a package someone else put at the path stops the run;
#   - parked (inert): never resubmitted (a new submission would replace the
#     parked one and could restart its review), only waited for, and also
#     KEY's only;
#   - absent: on a network that parks, read twice more, WARREN_ABSENT_RECHECK
#     seconds apart (default 5), and believed only if every read says so: a
#     node that lags (or one of several behind a public address) can answer
#     absent for a package that is parked. Then simulated first, and sent
#     with -gas-wanted = the simulated gas
#     x 1.3 and -gas-fee = that gas at the chain's price (>= 1ugnot/1000gas).
#     -max-deposit caps the storage deposit: the simulated fee x 1.5. On a
#     network that parks packages it is also at least 400 ugnot per byte of
#     the package's non-test .gno source (and at least 5 GNOT), because a
#     parked package is charged nothing when it is submitted: the code is
#     compiled, init runs and the deposit is taken from its creator, against
#     the cap stamped at submission, only when the approver enables it, and a
#     cap too low would leave the package parked for good. Measured on gnodev
#     (docs/design-core.md, Launch; wave 4): a package's deposit is 0.2 to 2.0
#     bytes per source byte (scene's sprite tables 0.2, the world 0.7, a
#     launch room with its registration in the world 1.0 to 2.0), so 4 bytes
#     (400 ugnot) leaves headroom; a room's registration alone is some 12 KB
#     (a 1 KB room stored 13.2 KB), which the 5 GNOT floor covers. Only what
#     is stored is charged.
#
# Waiting. Every change of a package's status (absent, parked, live, and the
# chain's reason for a parked one) is logged with the time. A node that does
# not answer is waited out, not fatal. A parked package that becomes absent
# was rejected by an approver or withdrawn by its creator: the run stops and
# does not resubmit it. Every WARREN_BALANCE_EVERY seconds (default 600) the
# key's balance is compared with the deposits still to be charged: the ones
# measured on Onyx (tools/chain.sh, deposit_of) for the packages not live yet,
# plus WARREN_DEPOSIT_EXTRA (ugnot, default 0), with 25% headroom; a
# shortfall is a warning, logged when it starts and every hour while it
# lasts, because the network enables a package only if its creator can pay.
# The chain gives no other sign: on a gno v1.8.1 chain with the inert policy
# an enable its creator could not pay failed ("insufficient coins"), and the
# package stayed parked with the same status and reason as before.
#
# The key's password is read from WARREN_PASSFILE (default
# ~/.warren/<net>-dev.pass) and piped to gnokey. Other env: GNOKEY,
# GNOKEY_HOME, WARREN_RPC, WARREN_GAS_MARGIN, WARREN_LIVE_WAIT (seconds to
# wait for the packages to go live: default 345600, four days, on Onyx and
# mainnet, and 1800 on a local chain), WARREN_POLL (seconds between looks:
# default 30 on a network that parks, 5 otherwise), WARREN_DEPOSIT_PER_BYTE
# (the 400 above, in ugnot), WARREN_DEPOSIT_MIN (the 5 GNOT, in ugnot) and
# WARREN_ABSENT_RECHECK. See tools/chain.sh. Exit status: 0 all live (or,
# with -s, all submitted); 1 a failure that running again may cure; 3
# stopped for a person.
set -euo pipefail

NET=onyx
KEY=warren-dev
KEYHOME=
STRIP=
MODE=both
UNTIL=
usage() { echo "usage: $0 [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] [-s | -w [-u paths]] <pkgdir>..." >&2; exit 2; }
while getopts "n:k:H:Tswu:" opt; do
  case $opt in
    n) NET=$OPTARG ;;
    k) KEY=$OPTARG ;;
    H) KEYHOME=$OPTARG ;;
    T) STRIP=1 ;;
    s) MODE="submit" ;;
    w) MODE="wait" ;;
    u) UNTIL=$OPTARG ;;
    *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -gt 0 ] || usage
[ -z "$UNTIL" ] || [ "$MODE" != submit ] || usage

# shellcheck source=chain.sh
. "$(dirname "$0")/chain.sh"
chain_init

PARKS=
parks && PARKS=1
if [ "$NET" = local ]; then WAIT=${WARREN_LIVE_WAIT:-1800}; else WAIT=${WARREN_LIVE_WAIT:-345600}; fi
POLL=${WARREN_POLL:-$([ -n "$PARKS" ] && echo 30 || echo 5)}
BALANCE_EVERY=${WARREN_BALANCE_EVERY:-600}
EXTRA=${WARREN_DEPOSIT_EXTRA:-0}
PER_BYTE=${WARREN_DEPOSIT_PER_BYTE:-400}
DEP_MIN=${WARREN_DEPOSIT_MIN:-5000000}
RECHECK=${WARREN_ABSENT_RECHECK:-5}
[ -n "$PARKS" ] || { PER_BYTE=0; DEP_MIN=0; } # nothing parks: the simulation is exact

# floor_for DIR: the least -max-deposit (ugnot) for the package in DIR.
floor_for() {
  local n f
  n=$(find "$1" -maxdepth 1 -type f -name '*.gno' ! -name '*_test.gno' ! -name '*_filetest.gno' -exec cat {} + | wc -c)
  f=$(( n * PER_BYTE ))
  [ "$f" -lt "$DEP_MIN" ] && f=$DEP_MIN
  echo "$f"
}

# The packages, by module path, in the order given.
DIRS=() MODS=()
for dir in "$@"; do
  dir=${dir%/}
  [ -f "$dir/gnomod.toml" ] || die "no gnomod.toml in $dir"
  mod=$(sed -nE 's/^module *= *"(.*)"/\1/p' "$dir/gnomod.toml")
  [ -n "$mod" ] || die "no module in $dir/gnomod.toml"
  DIRS+=("$dir") MODS+=("$mod")
done
if [ -n "$UNTIL" ]; then
  for u in ${UNTIL//,/ }; do
    case " ${MODS[*]} " in *" $u "*) ;; *) usage ;; esac
  done
fi
# The packages, in words: the one path, or "all N packages".
if [ ${#MODS[@]} = 1 ]; then ALL=${MODS[0]}; else ALL="all ${#MODS[@]} packages"; fi

# awaited MOD: whether the wait is for MOD (every package, without -u).
awaited() {
  [ -z "$UNTIL" ] && return 0
  case ",$UNTIL," in *",$1,"*) return 0 ;; esac
  return 1
}

# check_creator MOD STATUS: the world's admin, the first steward and every
# launch room's owner are whoever submitted the package: never build on
# someone else's.
check_creator() {
  local creator
  creator=$(pkg_creator "$1") || die "cannot read who submitted $1 from $RPC"
  [ "$creator" = "$ADDR" ] || halt "$1 is $2 but was submitted by ${creator:-an unknown account}, not by $KEY ($ADDR)"
}

# submit: send every package that is absent, in order. Every status is read
# first, and the creator of every package already there checked, so that a
# package someone else put at one of the paths stops the run before anything
# is sent. On a network that parks, absent must be the answer of three reads.
submit() {
  local i st mod dir floor src sts meta look absent
  sts=()
  for i in "${!MODS[@]}"; do
    st=$(pkg_status "${MODS[$i]}") || st=
    case $st in
      live|inert|absent) ;;
      *) die "cannot read the status of ${MODS[$i]} from $RPC" ;;
    esac
    sts[i]=$st
  done
  if [ -n "$PARKS" ]; then
    for look in 2 3; do
      absent=
      for i in "${!MODS[@]}"; do [ "${sts[$i]}" != absent ] || absent=1; done
      [ -n "$absent" ] || break
      sleep "$RECHECK"
      for i in "${!MODS[@]}"; do
        [ "${sts[$i]}" = absent ] || continue
        st=$(pkg_status "${MODS[$i]}") || st=
        case $st in
          absent) ;;
          live|inert) tlog "   ${MODS[$i]}: absent at first, $st at look $look; not resubmitting" ;;
          *) die "cannot read the status of ${MODS[$i]} from $RPC" ;;
        esac
        sts[i]=$st
      done
    done
  fi
  for i in "${!MODS[@]}"; do
    case ${sts[$i]} in live|inert) check_creator "${MODS[$i]}" "${sts[$i]}" ;; esac
  done
  for i in "${!MODS[@]}"; do
    mod=${MODS[$i]} dir=${DIRS[$i]} st=${sts[$i]}
    case $st in
      live)
        meta=$(pkg_meta "$mod") || meta=
        case $meta in
          *'"pending":true'*) log "== $mod live (a redeploy is parked over it), skipping" ;;
          *) log "== $mod live, skipping" ;;
        esac
        continue ;;
      inert)
        log "== $mod already submitted and parked; not resubmitting"
        continue ;;
    esac
    floor=$(floor_for "$dir")
    src=$dir
    if [ -n "$STRIP" ]; then
      src=$(mktemp -d)
      find "$dir" -maxdepth 1 -type f ! -name '*_test.gno' ! -name '*_filetest.gno' -exec cp {} "$src/" \;
    fi
    tlog "== submitting $mod${STRIP:+ (without tests)}"
    tx "addpkg $mod" "atleast:$floor" addpkg -pkgpath "$mod" -pkgdir "$src" || failed "submitting $mod"
    [ "$src" = "$dir" ] || rm -rf "$src"
  done
}

# outstanding: the deposits (ugnot) still to be charged for the packages
# whose last known status (ST) is not live, plus EXTRA.
outstanding() {
  local i sum=$EXTRA
  for i in "${!MODS[@]}"; do
    [ "${ST[$i]}" = live ] || sum=$(( sum + $(deposit_of "${MODS[$i]}") ))
  done
  echo "$sum"
}

# wait_live: watch every package until those in UNTIL (all, if empty) are
# live, logging each change with the time; give up after WAIT seconds.
wait_live() {
  local i meta st why ready t0 now last_bal=0 short_since=0 short_said=0 quiet='' beat out bal need parked gone=''
  ST=() WHY=() GONE=()
  for i in "${!MODS[@]}"; do ST[i]=''; WHY[i]=''; GONE[i]=0; done
  t0=$(date +%s)
  beat=$t0
  tlog "waiting for ${UNTIL:-$ALL} to go live (at most ${WAIT}s; a look every ${POLL}s)"
  while :; do
    out=
    for i in "${!MODS[@]}"; do
      [ "${ST[$i]}" = live ] && continue
      if ! meta=$(pkg_meta "${MODS[$i]}"); then
        out=1
        continue
      fi
      st=$(printf '%s' "$meta" | jq -r '.status // empty' 2>/dev/null) || st=
      why=$(printf '%s' "$meta" | jq -r '.reason // empty' 2>/dev/null) || why=
      [ -n "$st" ] || { out=1; continue; }
      # A node that lags behind (or one of several behind a public address)
      # can answer absent for a package just submitted: absent counts only
      # when three looks in a row say so.
      if [ "$st" = absent ]; then
        GONE[i]=$(( GONE[i] + 1 ))
        [ "${GONE[$i]}" -ge 3 ] || continue
      else
        GONE[i]=0
      fi
      if [ "$st" != "${ST[$i]}" ] || [ "$why" != "${WHY[$i]}" ]; then
        now=$(date +%s)
        if [ -z "${ST[$i]}" ]; then
          tlog "   ${MODS[$i]}: $st${why:+ ($why)}"
        else
          tlog "   ${MODS[$i]}: ${ST[$i]} -> $st${why:+ ($why)}, $(( now - t0 ))s into the wait"
        fi
        case $st in
          live|inert) [ -n "${ST[$i]}" ] || check_creator "${MODS[$i]}" "$st" ;;
          absent)
            if ! awaited "${MODS[$i]}"; then
              # Not what this wait is for: say so, and go on waiting.
              tlog "!! ${MODS[$i]} is absent: an approver rejected it or its creator withdrew it, or it was never submitted. This wait goes on until $UNTIL is live; the wait for all the packages stops on it."
            elif [ "${ST[$i]}" = inert ]; then
              halt "${MODS[$i]} was parked and is now absent: an approver rejected it, or its creator withdrew it. Nothing resubmits it by itself; running the launch again submits it anew. Its last answer: $meta"
            else
              halt "${MODS[$i]} is absent: an approver rejected it or its creator withdrew it after it was submitted, or it was never submitted. Nothing resubmits it by itself; running the launch again (or deploy.sh without -w) submits it anew."
            fi ;;
        esac
        ST[i]=$st WHY[i]=$why
      fi
    done
    if [ -n "$out" ] && [ -z "$quiet" ]; then
      tlog "   $RPC is not answering; waiting it out"
      quiet=1
    elif [ -z "$out" ] && [ -n "$quiet" ]; then
      tlog "   $RPC answers again"
      quiet=
    fi

    ready=1
    for i in "${!MODS[@]}"; do
      [ "${ST[$i]}" = live ] || ! awaited "${MODS[$i]}" || ready=
    done
    if [ -n "$ready" ]; then
      gone=
      for i in "${!MODS[@]}"; do [ "${ST[$i]}" != absent ] || gone="$gone ${MODS[$i]}"; done
      tlog "   ${UNTIL:-$ALL} live${gone:+; absent:$gone}"
      return 0
    fi

    now=$(date +%s)
    if [ -n "$PARKS" ] && [ $(( now - last_bal )) -ge "$BALANCE_EVERY" ]; then
      last_bal=$now
      if bal=$(balance); then
        need=$(( $(outstanding) * 125 / 100 ))
        if [ "$bal" -lt "$need" ]; then
          if [ "$short_since" = 0 ] || [ $(( now - short_said )) -ge 3600 ]; then
            tlog "!! WARNING: $KEY holds $(gnot "$bal") GNOT, less than the deposits still to be charged, $(gnot "$need") GNOT with 25% headroom (measured on Onyx). The network takes a package's deposit from its creator when it enables it; a package whose creator cannot pay stays parked. Fund $ADDR."
            short_said=$now
          fi
          [ "$short_since" != 0 ] || short_since=$now
        elif [ "$short_since" != 0 ]; then
          tlog "   $KEY now holds $(gnot "$bal") GNOT, enough for the deposits still to be charged ($(gnot "$need") GNOT with headroom)"
          short_since=0
        fi
      fi
    fi
    if [ $(( now - t0 )) -ge "$WAIT" ]; then
      parked=
      for i in "${!MODS[@]}"; do
        [ "${ST[$i]}" = live ] || parked="$parked $(pkg_meta "${MODS[$i]}" || echo "${MODS[$i]}: no answer")"
      done
      halt "still not live after ${WAIT}s:$parked"
    fi
    if [ $(( now - beat )) -ge 3600 ]; then
      beat=$now
      parked=0
      for i in "${!MODS[@]}"; do [ "${ST[$i]}" = live ] || parked=$(( parked + 1 )); done
      tlog "   still waiting: $parked of ${#MODS[@]} not live, $(plural $(( (now - t0) / 60 )) minute minutes) in"
    fi
    sleep "$POLL"
  done
}

if [ -n "$PARKS" ]; then how="parked until an approver enables them"; else how="live at once"; fi
log "deploying as $KEY ($ADDR) to $NET ($RPC, chain $CHAIN; new packages are $how)"
[ "$MODE" = wait ] || submit
[ "$MODE" = submit ] || wait_live
