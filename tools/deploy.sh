#!/usr/bin/env bash
# Deploy Warren package directories to a gno.land network, in the order
# given, waiting for each to go live before deploying the next (on Onyx a
# new package is parked "inert" until the gpao oracle enables it; a local
# gnodev has no such policy, so a package is live in the block that adds it).
#
# usage: tools/deploy.sh [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] <pkgdir>...
#
# -T leaves out *_test.gno and *_filetest.gno. gnokey uploads them and the
# chain parses them, which costs gas (measured on gnodev: scene 256.0M with
# them, 148.2M without), but they add nothing to the storage deposit; with them,
# gnoweb shows each package's tests next to its code.
#
# For each package:
#   - live already: skipped (so a second run deploys nothing), but only if
#     KEY submitted it: a package someone else put at the path stops the run;
#   - parked (inert): not resubmitted, only waited for (and also KEY's only);
#   - absent: simulated first, then sent with -gas-wanted = the simulated gas
#     x 1.3 and -gas-fee = that gas at the chain's price (>= 1ugnot/1000gas).
#     -max-deposit caps the storage deposit: the simulated fee x 1.5. On Onyx
#     and mainnet it is also at least 400 ugnot per byte of the package's
#     non-test .gno source (and at least 5 GNOT), because a network that parks
#     packages ("inert") charges nothing when they are submitted: the code is
#     compiled, init runs and the deposit is taken, against the cap stamped at
#     submission, only when the oracle enables it, and a cap too low would
#     leave the package parked for good. Measured on gnodev (docs/design-core.md,
#     Launch; wave 4): a package's deposit is 0.2 to 2.0 bytes per source byte
#     (scene's sprite tables 0.2, the world 0.7, a launch room with its
#     registration in the world 1.0 to 2.0), so 4 bytes (400 ugnot) leaves
#     headroom; a room's registration alone is some 12 KB (a 1 KB room stored
#     13.2 KB), which the 5 GNOT floor covers. Only what is stored is charged.
#
# The key's password is read from WARREN_PASSFILE (default
# ~/.warren/<net>-dev.pass) and piped to gnokey. Other env: GNOKEY,
# GNOKEY_HOME, WARREN_RPC, WARREN_GAS_MARGIN, WARREN_LIVE_WAIT (seconds to
# wait for the oracle, default 1800), WARREN_DEPOSIT_PER_BYTE (the 400 above,
# in ugnot) and WARREN_DEPOSIT_MIN (the 5 GNOT, in ugnot). See tools/chain.sh.
set -euo pipefail

NET=onyx
KEY=warren-dev
KEYHOME=
STRIP=
usage() { echo "usage: $0 [-n onyx|mainnet|local] [-k key] [-H gnokey-home] [-T] <pkgdir>..." >&2; exit 2; }
while getopts "n:k:H:T" opt; do
  case $opt in
    n) NET=$OPTARG ;;
    k) KEY=$OPTARG ;;
    H) KEYHOME=$OPTARG ;;
    T) STRIP=1 ;;
    *) usage ;;
  esac
done
shift $((OPTIND - 1))
[ $# -gt 0 ] || usage

# shellcheck source=chain.sh
. "$(dirname "$0")/chain.sh"
chain_init

WAIT=${WARREN_LIVE_WAIT:-1800}
PER_BYTE=${WARREN_DEPOSIT_PER_BYTE:-400}
DEP_MIN=${WARREN_DEPOSIT_MIN:-5000000}
[ "$NET" = local ] && { PER_BYTE=0; DEP_MIN=0; } # no parking: the simulation is exact

# floor_for DIR: the least -max-deposit (ugnot) for the package in DIR.
floor_for() {
  local n f
  n=$(find "$1" -maxdepth 1 -type f -name '*.gno' ! -name '*_test.gno' ! -name '*_filetest.gno' -exec cat {} + | wc -c)
  f=$(( n * PER_BYTE ))
  [ "$f" -lt "$DEP_MIN" ] && f=$DEP_MIN
  echo "$f"
}

# wait_live PATH: poll until the package is live, or give up after WAIT s.
wait_live() {
  local t=0 st meta
  while :; do
    st=$(pkg_status "$1" || true) # an RPC hiccup is "no answer", not the end
    [ "$st" = live ] && { [ "$t" -gt 0 ] && log "   live after ~${t}s"; return 0; }
    if [ "$t" -ge "$WAIT" ]; then
      meta=$(query vm/qpkgmeta_json "$1" || true)
      die "$1 is still not live after ${WAIT}s: $meta"
    fi
    if [ $((t % 60)) = 0 ]; then
      log "   waiting for $1 to go live (status: ${st:-no answer})"
    fi
    sleep 5
    t=$((t + 5))
  done
}

log "deploying as $KEY ($ADDR) to $NET ($RPC, chain $CHAIN)"
for dir in "$@"; do
  dir=${dir%/}
  [ -f "$dir/gnomod.toml" ] || die "no gnomod.toml in $dir"
  mod=$(sed -nE 's/^module *= *"(.*)"/\1/p' "$dir/gnomod.toml")
  [ -n "$mod" ] || die "no module in $dir/gnomod.toml"
  st=$(pkg_status "$mod" || true)
  case $st in
    live|inert)
      # The world's admin, the first steward and every launch room's owner
      # are whoever submitted the package: never build on someone else's.
      creator=$(pkg_creator "$mod" || true)
      [ "$creator" = "$ADDR" ] || die "$mod is $st but was submitted by ${creator:-an unknown account}, not by $KEY ($ADDR)" ;;
  esac
  case $st in
    live)
      if query vm/qpkgmeta_json "$mod" | grep -q '"pending":true'; then
        log "== $mod live (a redeploy is parked over it), skipping"
      else
        log "== $mod live, skipping"
      fi
      continue ;;
    inert)
      log "== $mod already submitted and parked; waiting for it, not resubmitting"
      wait_live "$mod"
      continue ;;
    absent) ;;
    *) die "cannot read the status of $mod from $RPC" ;;
  esac
  floor=$(floor_for "$dir")
  src=$dir
  if [ -n "$STRIP" ]; then
    src=$(mktemp -d)
    find "$dir" -maxdepth 1 -type f ! -name '*_test.gno' ! -name '*_filetest.gno' -exec cp {} "$src/" \;
  fi
  log "== deploying $mod${STRIP:+ (without tests)}"
  tx "addpkg $mod" "atleast:$floor" addpkg -pkgpath "$mod" -pkgdir "$src" || die "deploying $mod"
  [ "$src" = "$dir" ] || rm -rf "$src"
  wait_live "$mod"
done
