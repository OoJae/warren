#!/usr/bin/env bash
# A/B gas measurements behind docs/field-notes.md: each pair of tiny realms
# differs in one thing (one more function, a second file, methods on a type,
# the bytes strings.Index scans, an escaped variable), and the script prints
# the gas one call costs in each. Local chains only: it deploys with addpkg.
#
#   docs/field-notes/ab-gas.sh <rpc> <gnokey home> <key>
#   docs/field-notes/ab-gas.sh http://127.0.0.1:26657 /tmp/warren-keys test1
#
# Start a chain with
#   WARREN_RPC_PORT=26657 WARREN_KEYS_DIR=/tmp/warren-keys npm run node:dev -w @warren/web
# (README, "Run the web client locally"); its keys directory holds test1
# with an empty password. Every number is a simulation of the call (gnokey
# -simulate only) after the package is deployed, so each is the gas a real
# transaction would use. Two runs on 14 Dec 2026 against the same chain
# printed the same numbers row for row.
set -euo pipefail

rpc=${1:?rpc}; home=${2:?gnokey home}; key=${3:?key}
case $rpc in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "ab-gas.sh deploys packages: point it at a local chain, not $rpc" >&2; exit 2 ;;
esac
GNOBIN=${GNOBIN:-$(go env GOPATH)/bin}
gnokey=$GNOBIN/gnokey
chainid=${CHAIN_ID:-dev}
ns=${AB_NS:-gno.land/r/ab$(date +%s)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# pkg <name> writes $work/<name>/gnomod.toml; the caller writes the .gno files.
pkg() {
  mkdir -p "$work/$1"
  printf 'module = "%s/%s"\ngno = "0.9"\n' "$ns" "$1" > "$work/$1/gnomod.toml"
}
# funcs <n>: n unexported functions that nothing calls.
funcs() {
  for i in $(seq -w 1 "$1"); do printf 'func f%s() int { return %d }\n\n' "$i" "$((10#$i))"; done
}
# methods <n>: n methods of T that nothing calls.
methods() {
  for i in $(seq -w 1 "$1"); do printf 'func (t T) m%s() int { return t.n + %d }\n\n' "$i" "$((10#$i))"; done
}

# 1. one more package-level function: base, then base plus 20 and plus 80
pkg base;    printf 'package ab\n\nfunc Hit(cur realm) int { return 1 }\n' > "$work/base/a.gno"
pkg funcs20; { printf 'package ab\n\nfunc Hit(cur realm) int { return 1 }\n\n'; funcs 20; } > "$work/funcs20/a.gno"
pkg funcs80; { printf 'package ab\n\nfunc Hit(cur realm) int { return 1 }\n\n'; funcs 80; } > "$work/funcs80/a.gno"
# 2. calling a function the first time in a transaction, and a second file
pkg idle;    printf 'package ab\n\nfunc Hit(cur realm) int { return 1 }\n\nfunc h() int { return 1 }\n' > "$work/idle/a.gno"
pkg call;    printf 'package ab\n\nfunc Hit(cur realm) int { return h() }\n\nfunc h() int { return 1 }\n' > "$work/call/a.gno"
pkg file2;   printf 'package ab\n\nfunc Hit(cur realm) int { return h() }\n' > "$work/file2/a.gno"
             printf 'package ab\n\nfunc h() int { return 1 }\n' > "$work/file2/b.gno"
# 3. methods of a declared type, never called
pkg type0;   printf 'package ab\n\ntype T struct{ n int }\n\nfunc Hit(cur realm) int { return 1 }\n' > "$work/type0/a.gno"
pkg type20;  { printf 'package ab\n\ntype T struct{ n int }\n\nfunc Hit(cur realm) int { return 1 }\n\n'; methods 20; } > "$work/type20/a.gno"
# 4. strings.Index (interpreted) against chain/markdown.MatchCharsetN (native)
pkg scan
cat > "$work/scan/a.gno" <<'GNO'
package ab

import (
	"chain/markdown"
	"strings"
)

// Index scans s for a byte it does not hold, so it reads every byte.
func Index(cur realm, s string) int { return strings.Index(s, "~") }

// Native asks whether s is all lower-case letters, natively.
func Native(cur realm, s string) bool {
	return markdown.MatchCharsetN(s, 0, 0x07fffffe00000000, 0, 0x07fffffe00000000, 1, len(s))
}
GNO
# 5. writing a package variable directly, or through a second reference
#    (escaped), in a package whose block holds 80 functions
pkg plainvar; { printf 'package ab\n\nvar n int\n\nfunc Bump(cur realm) { n++ }\n\n'; funcs 80; } > "$work/plainvar/a.gno"
pkg escaped;  { printf 'package ab\n\nvar n int\n\n// escapes holds a second reference to n, so n is an object of its own.\nvar escapes = [...]any{&n}\n\nfunc Bump(cur realm) { n++ }\n\n'; funcs 80; } > "$work/escaped/a.gno"

# A package's name is the last element of its path.
for d in "$work"/*/; do
  n=$(basename "$d")
  for f in "$d"*.gno; do sed "s/^package ab\$/package $n/" "$f" > "$f.tmp" && mv "$f.tmp" "$f"; done
done

deploy() {
  "$gnokey" maketx addpkg -pkgpath "$ns/$1" -pkgdir "$work/$1" -gas-fee 1000000ugnot -gas-wanted 500000000 \
    -max-deposit 100000000ugnot -broadcast -chainid "$chainid" -remote "$rpc" -insecure-password-stdin -home "$home" "$key" \
    <<< "" > "$work/$1.deploy" 2>&1 || { cat "$work/$1.deploy" >&2; exit 1; }
}
# gas <pkg> <func> [args...]: the gas one call uses, simulated.
gas() {
  local p=$1 f=$2; shift 2
  local a=()
  for x in "$@"; do a+=(-args "$x"); done
  "$gnokey" maketx call -pkgpath "$ns/$p" -func "$f" ${a[@]+"${a[@]}"} -gas-fee 1000000ugnot -gas-wanted 100000000 \
    -max-deposit 10000000ugnot -broadcast -simulate only -chainid "$chainid" -remote "$rpc" -insecure-password-stdin \
    -home "$home" "$key" <<< "" 2>&1 | sed -n 's/^GAS USED: *//p'
}
send() {
  "$gnokey" maketx call -pkgpath "$ns/$1" -func "$2" -gas-fee 1000000ugnot -gas-wanted 100000000 \
    -max-deposit 10000000ugnot -broadcast -chainid "$chainid" -remote "$rpc" -insecure-password-stdin \
    -home "$home" "$key" <<< "" > /dev/null 2>&1
}

for p in base funcs20 funcs80 idle call file2 type0 type20 scan plainvar escaped; do deploy "$p"; done
# The variables' first write stores them; measure a later one.
send plainvar Bump; send escaped Bump

s100=$(printf 'a%.0s' $(seq 1 100)); s1100=$(printf 'a%.0s' $(seq 1 1100))
row() { printf '%-58s %12s\n' "$1" "$2"; }
echo "namespace $ns on $rpc, $(date -u +%Y-%m-%dT%H:%MZ)"
row "call" "gas used"
row "base: Hit() in a one-function realm" "$(gas base Hit)"
row "funcs20: the same plus 20 functions nothing calls" "$(gas funcs20 Hit)"
row "funcs80: the same plus 80 functions nothing calls" "$(gas funcs80 Hit)"
row "idle: Hit() plus one function h() it does not call" "$(gas idle Hit)"
row "call: Hit() calls h(), same file" "$(gas call Hit)"
row "file2: Hit() calls h(), h in a second file" "$(gas file2 Hit)"
row "type0: Hit() and a type T with no methods" "$(gas type0 Hit)"
row "type20: Hit() and a type T with 20 methods" "$(gas type20 Hit)"
row "scan: strings.Index over 100 bytes" "$(gas scan Index "$s100")"
row "scan: strings.Index over 1,100 bytes" "$(gas scan Index "$s1100")"
row "scan: markdown.MatchCharsetN over 100 bytes" "$(gas scan Native "$s100")"
row "scan: markdown.MatchCharsetN over 1,100 bytes" "$(gas scan Native "$s1100")"
row "plainvar: n++ on a package variable (80 functions)" "$(gas plainvar Bump)"
row "escaped: n++ on an escaped package variable (80 functions)" "$(gas escaped Bump)"
