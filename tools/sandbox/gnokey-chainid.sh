#!/usr/bin/env bash
# gnokey with "-chainid dev" replaced by $SANDBOX_RUN_CHAIN_ID, the chain id
# of the sandbox's current run (chainid.ts: SANDBOX_CHAIN_ID and the run's
# start, new at every reset). tools/launch.sh (through tools/chain.sh) names
# a local chain "dev"; the sandbox runs the launch with GNOKEY pointing here
# and every other argument is passed on unchanged. SANDBOX_GNOKEY is the
# real binary.
set -euo pipefail
: "${SANDBOX_RUN_CHAIN_ID:?set SANDBOX_RUN_CHAIN_ID to the chain id of the current run}"
: "${SANDBOX_GNOKEY:?set SANDBOX_GNOKEY to the real gnokey}"
args=()
prev=
for a in "$@"; do
  if [ "$prev" = -chainid ] && [ "$a" = dev ]; then a=$SANDBOX_RUN_CHAIN_ID; fi
  args+=("$a")
  prev=$a
done
exec "$SANDBOX_GNOKEY" ${args[@]+"${args[@]}"}
