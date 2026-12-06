#!/usr/bin/env bash
# Runs the web demo on http://localhost:8642 (DEMO_PORT), against testnet: the SEP-12
# verifier (services/sep12-kyc-server) writing attestations to the deployed
# identity-registry, and serving the web app (apps/identity-web).
#
# Usage: scripts/demo-web.sh [--prefix <name>]
#
# * Writes attestations on testnet with the verifier that scripts/demo-identity.sh
#   accredited (<prefix>-verifier in the Stellar CLI keystore, default prefix "ll").
#   Its key is read at run time and never written to disk.
# * Without that key, or without the Stellar CLI, it runs in dry run: only Node.js
#   is needed, and the SEP-10, SEP-12 and review flow works the same, but
#   attestations stay in memory, so the treasury refuses the donation.
# * Two compliance officers must approve each file: Ana Gómez (token
#   "demo-oficial") and Luis Pérez ("demo-oficial-2"). Files are screened
#   against the bundled OFAC SDN and UN snapshot ("Salvatore Mancuso" is on
#   OFAC's list) and a demo internal watchlist ("Pablo Escobar").
# * Server secrets and customer files live in .demo/ (ignored by git); the files
#   are encrypted with the DATA_KEY kept in .demo/secrets.env.
set -euo pipefail
cd "$(dirname "$0")/.."

prefix=ll
[ "${1:-}" = "--prefix" ] && prefix="$2"

secret=""
if command -v stellar >/dev/null 2>&1; then
  secret=$(stellar keys secret "$prefix-verifier" 2>/dev/null) || secret=""
fi
if [ -z "$secret" ]; then
  echo "No verifier key $prefix-verifier: DRY RUN, nothing is written on chain." >&2
  echo "To write attestations on testnet, run scripts/demo-identity.sh first." >&2
fi

for dir in services/sep12-kyc-server apps/identity-web; do
  [ -d "$dir/node_modules" ] || (cd "$dir" && npm ci --no-audit --no-fund)
done
(cd apps/identity-web && npm run build --silent)

mkdir -p .demo
if [ ! -f .demo/secrets.env ]; then
  (cd services/sep12-kyc-server && node -e '
    const { Keypair } = require("@stellar/stellar-sdk");
    const r = () => require("crypto").randomBytes(32).toString("hex");
    console.log(`SIGNING_SECRET=${Keypair.random().secret()}\nJWT_SECRET=${r()}\nSUBJECT_HMAC_KEY=${r()}`);
  ') > .demo/secrets.env
fi
# Customer files are encrypted at rest with DATA_KEY (added to older secrets files too).
grep -q '^DATA_KEY=' .demo/secrets.env ||
  node -e 'console.log(`DATA_KEY=${require("crypto").randomBytes(32).toString("hex")}`)' >> .demo/secrets.env
set -a
# shellcheck disable=SC1091
. .demo/secrets.env
set +a

port=${DEMO_PORT:-8642}
export PORT=$port HOME_DOMAIN=localhost:$port PUBLIC_URL=http://localhost:$port
export OFFICERS="Ana Gómez:demo-oficial,Luis Pérez:demo-oficial-2"
export WATCHLIST="pablo escobar"
export DATA_DIR="$PWD/.demo/data"
export WEB_DIR="$PWD/apps/identity-web/dist"
if [ -n "$secret" ]; then
  export SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
  export IDENTITY_REGISTRY_ID
  IDENTITY_REGISTRY_ID=$(node -p 'require("./deployments/testnet.json").contracts["identity-registry"].contract_id')
  export VERIFIER_SECRET="$secret"
else
  unset SOROBAN_RPC_URL IDENTITY_REGISTRY_ID VERIFIER_SECRET
fi

echo "Demo on http://localhost:$port  (officer tokens: demo-oficial, demo-oficial-2)"
cd services/sep12-kyc-server
exec npm start --silent
