#!/usr/bin/env bash
# Generates the TypeScript clients of budget-treasury and identity-registry
# from the release WASM into bindings/typescript/<contract>.
#
# Usage: scripts/generate-bindings.sh
#
# The clients are network-agnostic: pass the contract id, RPC URL and network
# passphrase when you create them (see deployments/<network>.json).
# Never edit the generated files by hand; run this script again instead.
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build.sh > /dev/null

for contract in budget-treasury identity-registry; do
  out="bindings/typescript/$contract"
  stellar contract bindings typescript \
    --wasm "target/wasm32v1-none/release/${contract//-/_}.wasm" \
    --output-dir "$out" \
    --overwrite
  echo "Generated $out from commit $(git rev-parse --short HEAD)."
done
