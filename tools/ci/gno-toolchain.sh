#!/usr/bin/env bash
# The gno toolchain Warren is built and tested with: gno, gnokey and gnodev
# from one tag of github.com/gnolang/gno, built by that tag's own
# `make install`, the same way as on a developer's machine (README, "Tests").
#
# usage: tools/ci/gno-toolchain.sh version        print the tag
#        tools/ci/gno-toolchain.sh fetch DIR      clone the tag into DIR/gno
#        tools/ci/gno-toolchain.sh build DIR      build into DIR/bin
#
# CI runs fetch, then sets up the Go that DIR/gno/go.mod names, then build,
# and caches DIR. The workflows key that cache on this file's hash, so
# changing the tag (or anything else here) rebuilds the toolchain.
#
# DIR/gno is also GNOROOT. gno reads the standard libraries from
# gnovm/stdlibs, and `gno test`, `gno lint` and gnodev resolve the example
# packages Warren imports (gno.land/p/nt/avl/v0, .../ufmt/v0, .../mux/v0,
# p/moul/txlink/v0 and the rest) from examples/: the Warren tree under gno/
# is a workspace (gno/gnowork.toml) and anything it does not hold comes from
# GNOROOT. make install bakes DIR/gno into gno and gnodev as their default
# GNOROOT; CI exports GNOROOT as well, so a cache restored at another path
# would still work.
set -euo pipefail

GNO_VERSION=v1.8.1
# The commit the tag names, so that a moved tag fails the build instead of
# silently testing against other code.
GNO_COMMIT=296f29ac3a70e2110bdc84c0975aa43625b31132
GNO_REPO=https://github.com/gnolang/gno

usage() { echo "usage: $0 version | fetch DIR | build DIR" >&2; exit 2; }

cmd=${1:-}
case $cmd in
  version) echo "$GNO_VERSION"; exit 0 ;;
  fetch|build) [ $# -eq 2 ] || usage ;;
  *) usage ;;
esac
dir=$2
src=$dir/gno

case $cmd in
  fetch)
    [ ! -e "$src" ] || { echo "$src already exists" >&2; exit 1; }
    mkdir -p "$dir"
    git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$GNO_VERSION" "$GNO_REPO" "$src"
    head=$(git -C "$src" rev-parse HEAD)
    [ "$head" = "$GNO_COMMIT" ] || { echo "$GNO_VERSION is $head, expected $GNO_COMMIT" >&2; exit 1; }
    echo "gno $GNO_VERSION ($head) in $src; it wants $(sed -n 's/^go //p' "$src/go.mod" | head -1)"
    ;;
  build)
    [ -f "$src/Makefile" ] || { echo "no checkout at $src: run fetch first" >&2; exit 1; }
    mkdir -p "$dir/bin"
    bin=$(cd "$dir/bin" && pwd)
    # make install: gnokey (gno.land), gno (gnovm) and gnodev (contribs),
    # each with `go install`, so GOBIN decides where they land.
    GOBIN=$bin make --no-print-directory -C "$src" install
    for b in gno gnokey gnodev; do
      [ -x "$bin/$b" ] || { echo "make install did not produce $bin/$b" >&2; exit 1; }
    done
    "$bin/gno" version
    # The checkout's history is not needed at run time: keep the cache small.
    rm -rf "$src/.git"
    ;;
esac
