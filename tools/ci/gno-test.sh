#!/usr/bin/env bash
# Runs gno test on every Warren package, each in a gno process of its own.
#
# Why not one `gno test ./p/nym-warren001/... ./r/nym-warren001/...`: in one
# process, a package's tests see realms that earlier packages' tests
# imported, as those tests left them. A test that imports a launch room
# initializes it for the packages that follow, and the world's storage
# figures in a filetest's goldens then depend on what ran before it. With
# several packages tested at once (gno test's default -p), the order changes
# from run to run, so those failures come and go; with -p 1 they are steady
# but many. One process per package gives each package a fresh store, as it
# has on chain, and the same result every run.
#
# Usage: tools/ci/gno-test.sh [gno test flags...]
#   e.g. tools/ci/gno-test.sh -v, or -update-golden-tests.
# GNO_TEST_JOBS sets how many packages run at once (default: CPU count).
# GNO names the gno binary (default: gno on PATH).
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root/gno"

gno=${GNO:-gno}
jobs=${GNO_TEST_JOBS:-$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)}
tmp=$(mktemp -d "${TMPDIR:-/tmp}/warren-gno-test.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

pkgs=$(find ./p/nym-warren001 ./r/nym-warren001 -name gnomod.toml -exec dirname {} \; | LC_ALL=C sort)
count=$(printf '%s\n' "$pkgs" | wc -l | tr -d ' ')

# One package: its output to <tmp>/<n>.log, its exit status to <tmp>/<n>.rc.
# gno locks its module cache while it reads it, and a second process that
# finds the lock held fails ("modcache already locked") rather than wait:
# only that failure is run again, up to 10 times.
export gno tmp
run_one() {
	local pkg=$1 key rc
	key=$(printf '%s' "$pkg" | tr '/.' '__')
	shift
	set +e
	for _ in 1 2 3 4 5 6 7 8 9 10; do
		"$gno" test "$@" "$pkg/" >"$tmp/$key.log" 2>&1
		rc=$?
		[ "$rc" = 0 ] && break
		grep -q 'modcache already locked' "$tmp/$key.log" || break
		sleep "0.$((RANDOM % 9 + 1))"
	done
	echo "$rc" >"$tmp/$key.rc"
	set -e
}
export -f run_one

printf '%s\n' "$pkgs" | xargs -P "$jobs" -I{} bash -c 'run_one "$@"' _ {} "$@"

failed=0
for pkg in $pkgs; do
	key=$(printf '%s' "$pkg" | tr '/.' '__')
	rc=$(cat "$tmp/$key.rc" 2>/dev/null || echo 1)
	if [ "$rc" != 0 ]; then
		failed=$((failed + 1))
		echo "=== $pkg (exit $rc)"
		cat "$tmp/$key.log"
	else
		grep -E '^(ok|\?) ' "$tmp/$key.log" || echo "ok      $pkg"
	fi
done

if [ "$failed" -gt 0 ]; then
	echo "FAIL: $failed of $count packages"
	exit 1
fi
echo "ok: all $count packages"
