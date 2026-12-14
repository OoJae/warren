# shellcheck shell=bash disable=SC2034 # WEB and TX_* are for the scripts that source this
# Shared by tools/deploy.sh and tools/launch.sh: sourced, never run.
#
# Callers set NET (onyx|mainnet|local), KEY (gnokey key name) and optionally
# KEYHOME (gnokey -home; "" = gnokey's default), then call chain_init.
#
# Every transaction goes through tx(): it simulates first (-simulate only),
# then broadcasts with -gas-wanted = gas used x WARREN_GAS_MARGIN percent and
# -gas-fee = that gas at the chain's current price (never below the 1 ugnot
# per 1000 gas minimum), so nothing pays for a fixed 200M-gas guess. The key's
# password is piped from WARREN_PASSFILE (default ~/.warren/<net>-dev.pass)
# straight into gnokey; these scripts never print or copy it.
#
# The simulation is a signed transaction, handed to the node to run and not
# commit. A node that broadcast it instead would run the same message, at
# the simulation's fee and deposit cap, so point WARREN_RPC only at a node
# you trust. The caps are kept low for that reason: a call is simulated
# with 100M gas (a 0.1 GNOT fee) and a 10 GNOT deposit cap; only addpkg
# needs the 2B gas (scene's parse) and the 100 GNOT cap.
#
# Env overrides: GNOKEY (binary), GNOKEY_HOME (key home), WARREN_PASSFILE,
# WARREN_RPC (node), WARREN_WEB (gnoweb, for the links printed at the end),
# WARREN_GAS_MARGIN (percent, default 130), WARREN_SIM_GAS (gas-wanted of an
# addpkg's simulation, default 2000000000; Onyx's block limit is 3B),
# WARREN_SIM_CALL_GAS (of a call's, default 100000000), WARREN_SIM_DEPOSIT
# and WARREN_SIM_CALL_DEPOSIT (their deposit caps in ugnot, default
# 100000000 and 10000000).

chain_init() {
  case $NET in
    onyx)    RPC=https://rpc.onyx.testnets.gno.land:443; CHAIN=onyx-1;    WEB=https://onyx.testnets.gno.land ;;
    mainnet) RPC=https://rpc.gno.land:443;               CHAIN=gnoland-1; WEB=https://gno.land ;;
    local)   RPC=http://127.0.0.1:26657;                 CHAIN=dev;       WEB=http://127.0.0.1:8888 ;;
    *) echo "unknown network $NET (onyx, mainnet or local)" >&2; exit 2 ;;
  esac
  RPC=${WARREN_RPC:-$RPC}
  WEB=${WARREN_WEB:-$WEB}
  GNOKEY=${GNOKEY:-$(go env GOPATH)/bin/gnokey}
  KEYHOME=${KEYHOME:-${GNOKEY_HOME:-}}
  PASSFILE=${WARREN_PASSFILE:-$HOME/.warren/${NET}-dev.pass}
  MARGIN=${WARREN_GAS_MARGIN:-130}
  SIM_GAS=${WARREN_SIM_GAS:-2000000000}
  SIM_CALL_GAS=${WARREN_SIM_CALL_GAS:-100000000}
  SIM_DEPOSIT=${WARREN_SIM_DEPOSIT:-100000000}
  SIM_CALL_DEPOSIT=${WARREN_SIM_CALL_DEPOSIT:-10000000}
  HOMEFLAG=()
  [ -n "$KEYHOME" ] && HOMEFLAG=(-home "$KEYHOME")
  command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }
  [ -x "$GNOKEY" ] || { echo "gnokey not found at $GNOKEY (set GNOKEY)" >&2; exit 2; }
  [ -r "$PASSFILE" ] || { echo "no password file at $PASSFILE (set WARREN_PASSFILE)" >&2; exit 2; }
  ADDR=$("$GNOKEY" list ${HOMEFLAG[@]+"${HOMEFLAG[@]}"} 2>/dev/null | sed -nE "s/^[0-9]+\. $KEY \([a-z]+\) - addr: (g1[a-z0-9]+) .*/\1/p")
  [ -n "$ADDR" ] || { echo "no key \"$KEY\" in gnokey's home${KEYHOME:+ $KEYHOME}" >&2; exit 2; }
}

log()  { printf '%s\n' "$*"; }
die()  { printf 'FAILED: %s\n' "$*" >&2; exit 1; }

# password: the key's password on stdin for gnokey -insecure-password-stdin.
password() { cat "$PASSFILE"; echo; }

# fee_for GAS PRICE_AMOUNT PRICE_GAS -> "<n>ugnot": GAS at the given price,
# rounded up, never below 1 ugnot per 1000 gas.
fee_for() {
  local gas=$1 amt=${2:-1} per=${3:-1000} min fee
  min=$(( (gas + 999) / 1000 ))
  fee=$(( (gas * amt + per - 1) / per ))
  if [ "$fee" -gt "$min" ]; then
    fee=$(( fee + fee / 20 )) # the price has risen: 5% headroom, as gnokey suggests
  else
    fee=$min
  fi
  echo "${fee}ugnot"
}

# query PATH DATA: a raw ABCI query's data, or "" (and status 1) on error.
query() {
  local out
  out=$("$GNOKEY" query "$1" -data "$2" -remote "$RPC" 2>&1) || return 1
  case $out in *"--= Error =--"*) return 1 ;; esac
  printf '%s\n' "$out" | sed -n 's/^data: //p'
}

# qeval PKG EXPR: the string a read function returns (vm/qeval_json).
qeval() {
  local out
  out=$(query vm/qeval_json "$1.$2") || { echo "qeval $1.$2 failed" >&2; return 1; }
  printf '%s' "$out" | jq -r '.results[0].V.value // empty'
}

# pkg_status PATH: live, inert or absent ("" if the node did not answer).
pkg_status() { query vm/qpkgmeta_json "$1" | jq -r '.status // empty' 2>/dev/null; }

# pkg_creator PATH: the address that submitted the package ("" if none).
pkg_creator() { query vm/qpkgmeta_json "$1" | jq -r '.creator // empty' 2>/dev/null; }

# tx KIND DEPOSIT SUBCMD ARGS...: simulate, then sign and broadcast
# "gnokey maketx SUBCMD ARGS..." as KEY. DEPOSIT is the -max-deposit cap of
# the real transaction in ugnot: a number, "atleast:<n>" (the simulated
# storage fee x 1.5, but at least n) or "auto" (atleast:500000, a player's
# usual cap). Only what the state grows by is charged; the cap only bounds
# it. KIND labels the log line.
# Sets TX_GAS (gas used), TX_BYTES (storage delta), TX_FEE (gas fee) and
# TX_OUT (gnokey's output); returns 1 and prints the error if either step
# fails.
tx() {
  local kind=$1 dep=$2 sub=$3; shift 3
  local common=(-broadcast -chainid "$CHAIN" -remote "$RPC" -insecure-password-stdin ${HOMEFLAG[@]+"${HOMEFLAG[@]}"})
  local sim used sfee amt per gw fee sgas=$SIM_GAS sdep=$SIM_DEPOSIT
  [ "$sub" = addpkg ] || { sgas=$SIM_CALL_GAS; sdep=$SIM_CALL_DEPOSIT; }
  sim=$(password | "$GNOKEY" maketx "$sub" "$@" -gas-wanted "$sgas" -gas-fee "$(fee_for "$sgas")" \
        -max-deposit "${sdep}ugnot" -simulate only "${common[@]}" "$KEY" 2>&1) || true
  # A here-string, not a pipe: under pipefail, grep -q leaving early made printf die of SIGPIPE on long
  # output, and a passing simulation read as a failed one.
  if ! grep -q '^OK!' <<<"$sim"; then
    printf '   simulation of %s failed:\n%s\n' "$kind" "$(printf '%s\n' "$sim" | grep -v '^Enter password' | head -12)" >&2
    return 1
  fi
  used=$(printf '%s\n' "$sim" | sed -n 's/^GAS USED: *//p')
  sfee=$(printf '%s\n' "$sim" | sed -nE 's/^STORAGE FEE: *([0-9]+)ugnot.*/\1/p')
  amt=$(printf '%s\n' "$sim" | sed -nE 's/.*current gas price: ([0-9]+)ugnot\/([0-9]+)gas.*/\1/p')
  per=$(printf '%s\n' "$sim" | sed -nE 's/.*current gas price: ([0-9]+)ugnot\/([0-9]+)gas.*/\2/p')
  gw=$(( (used * MARGIN + 99) / 100 ))
  fee=$(fee_for "$gw" "${amt:-1}" "${per:-1000}")
  case $dep in
    auto) dep=atleast:500000 ;;
  esac
  case $dep in
    atleast:*)
      local floor=${dep#atleast:}
      dep=$(( ${sfee:-0} * 3 / 2 ))
      [ "$dep" -lt "$floor" ] && dep=$floor
      [ "$dep" -gt 0 ] || dep=100000 ;;
  esac
  TX_OUT=$(password | "$GNOKEY" maketx "$sub" "$@" -gas-wanted "$gw" -gas-fee "$fee" -max-deposit "${dep}ugnot" \
           "${common[@]}" "$KEY" 2>&1) || true
  if ! grep -q '^OK!' <<<"$TX_OUT"; then
    printf '   %s failed:\n%s\n' "$kind" "$(printf '%s\n' "$TX_OUT" | grep -v '^Enter password' | head -12)" >&2
    return 1
  fi
  TX_GAS=$(printf '%s\n' "$TX_OUT" | sed -n 's/^GAS USED: *//p')
  TX_BYTES=$(printf '%s\n' "$TX_OUT" | sed -nE 's/^STORAGE DELTA: *(-?[0-9]+) bytes/\1/p')
  TX_FEE=$fee
  log "   ok: gas used ${TX_GAS} (wanted ${gw}, simulated ${used}), fee ${fee}, storage ${TX_BYTES:-0} B (cap ${dep}ugnot)"
}
