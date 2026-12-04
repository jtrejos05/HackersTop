#!/usr/bin/env bash
# Deploys identity-registry and a budget-treasury that requires verified donors
# and payees, then runs the KYC/KYB story end to end on testnet:
#
#   1. The council (two admins) accredits a KYC/KYB verifier.
#   2. The verifier attests a donor (KYC), a supplier (KYB) and the
#      foundation's treasury itself (KYB, with the hash of its NIT).
#   3. Two members of the foundation require verified donors and payees.
#   4. The verified donor funds the treasury; an unverified one is refused
#      (DonorNotVerified, #17).
#   5. The treasury pays the verified supplier; a payment to an unverified
#      address is refused (PayeeNotVerified, #19).
#   6. The council revokes the donor, who can no longer fund (#17) and whom
#      the verifier cannot attest again (BlockedByCouncil, #14).
#
# Every transaction is printed with its stellar.expert link, and the instances
# and evidence are recorded in deployments/testnet.json.
#
# Usage: scripts/demo-identity.sh [--prefix <name>]
#
# * All accounts are throwaway testnet identities created in the Stellar CLI
#   keystore as <prefix>-council1, <prefix>-verifier, ... (default prefix
#   "ll") and funded by friendbot. No key is read from or written to this
#   repository.
# * The treasury holds native XLM, so friendbot funds are enough.
# * All data is demo data: the foundation's NIT 900123456-8 is made up.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
prefix=ll
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix="$2"; shift 2 ;;
    *) sed -n '2,28p' "$0" >&2; exit 1 ;;
  esac
done

EXPLORER=https://stellar.expert/explorer/testnet/tx
log=$(mktemp)
trap 'rm -f "$log"' EXIT
evidence=()

step() { printf '\n== %s\n' "$*"; }

# key <role>: the CLI identity for a role, created and funded if missing.
key() {
  local name="$prefix-$1"
  if ! stellar keys address "$name" >/dev/null 2>&1; then
    stellar keys generate "$name" --network "$NET" --fund >/dev/null 2>&1
  fi
  echo "$name"
}
addr() { stellar keys address "$(key "$1")"; }

# send <label> <source role> <contract> <fn> [args...]: a transaction that must succeed.
send() {
  local label=$1 src=$2 id=$3
  shift 3
  if ! stellar contract invoke --id "$id" --source-account "$(key "$src")" --network "$NET" \
    --send=yes -- "$@" >"$log.out" 2>"$log"; then
    cat "$log" >&2
    echo "FAILED: $label" >&2
    exit 1
  fi
  local hash
  # The explorer link the CLI prints; events also carry 32-byte hashes.
  hash=$(grep -oE 'tx/[0-9a-f]{64}' "$log" | tail -1 | cut -d/ -f2)
  echo "  ok   $label -> $(cat "$log.out")"
  echo "       $EXPLORER/$hash"
  evidence+=("$label=$EXPLORER/$hash")
  LAST_OUT=$(tr -d '"' <"$log.out")
}

# refuse <label> <error code> <source role> <contract> <fn> [args...]: must fail with that code.
refuse() {
  local label=$1 code=$2 src=$3 id=$4
  shift 4
  if stellar contract invoke --id "$id" --source-account "$(key "$src")" --network "$NET" \
    --send=yes -- "$@" >"$log.out" 2>"$log"; then
    echo "UNEXPECTED SUCCESS: $label" >&2
    exit 1
  fi
  if ! grep -q "Error(Contract, #$code)" "$log"; then
    cat "$log" >&2
    echo "FAILED: $label did not fail with #$code" >&2
    exit 1
  fi
  echo "  ok   $label -> refused with Error(Contract, #$code)"
  evidence+=("$label=simulation error Error(Contract, #$code)")
}

read_only() {
  local id=$1
  shift
  stellar contract invoke --id "$id" --source-account "$(key council1)" --network "$NET" \
    --send=no -- "$@" 2>/dev/null
}

hash_of() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }

step "Accounts (friendbot)"
for role in council1 council2 coordinator approver verifier donor stranger supplier unverified; do
  printf '  %-11s %s\n' "$role" "$(addr "$role")"
done

step "Build"
stellar contract build >/dev/null
REG_WASM=target/wasm32v1-none/release/identity_registry.wasm
TRE_WASM=target/wasm32v1-none/release/budget_treasury.wasm
XLM=$(stellar contract id asset --asset native --network "$NET")

step "Deploy identity-registry (council: council1, council2)"
REG=$(stellar contract deploy --wasm "$REG_WASM" --source-account "$(key council1)" --network "$NET" \
  -- --admins "[\"$(addr council1)\",\"$(addr council2)\"]" 2>/dev/null)
echo "  $REG"

step "Deploy budget-treasury (members: coordinator, approver; token: XLM)"
TRE=$(stellar contract deploy --wasm "$TRE_WASM" --source-account "$(key council1)" --network "$NET" \
  -- --admins "[\"$(addr coordinator)\",\"$(addr approver)\"]" --token "$XLM" --token_symbol XLM 2>/dev/null)
echo "  $TRE"

step "1. The council accredits the verifier (two signatures)"
send accredit_proposed council1 "$REG" propose --proposer "$(addr council1)" --action \
  "{\"AccreditVerifier\":{\"verifier\":\"$(addr verifier)\",\"accreditation\":{\"kyc\":true,\"kyb\":true,\"max_level\":2,\"home_domain\":\"kyc.example.org\"}}}"
send accredit_approved council2 "$REG" approve --approver "$(addr council2)" --id "$LAST_OUT"

step "2. The verifier attests the donor, the supplier and the foundation's treasury"
expires=$(($(date +%s) + 365 * 24 * 3600))
claim() { # claim <kind> <subject_ref> <evidence>
  echo "{\"kind\":\"$1\",\"level\":1,\"subject_ref\":\"$2\",\"evidence_hash\":\"$(hash_of "$3")\",\"expires_at\":$expires}"
}
# KYC refs are an HMAC only the verifier can link to a person; here, a demo hash.
send donor_verified_kyc verifier "$REG" attest --verifier "$(addr verifier)" --subject "$(addr donor)" \
  --claim "$(claim Kyc "$(hash_of "demo-donor-$prefix")" "evidence-donor-$prefix")"
send supplier_verified_kyb verifier "$REG" attest --verifier "$(addr verifier)" --subject "$(addr supplier)" \
  --claim "$(claim Kyb "$(hash_of "kyb:COL:900765432")" "evidence-supplier-$prefix")"
# Public on purpose: anyone can recompute sha256("kyb:COL:900123456") from the NIT.
NIT_REF=$(hash_of "kyb:COL:900123456")
send foundation_treasury_verified_kyb verifier "$REG" attest --verifier "$(addr verifier)" --subject "$TRE" \
  --claim "$(claim Kyb "$NIT_REF" "evidence-foundation-$prefix")"
echo "  The foundation is real: treasury KYB = $(read_only "$REG" status --subject "$TRE" --kind Kyb)"

step "3. The foundation requires verified donors and payees (two members)"
send compliance_proposed coordinator "$TRE" propose --proposer "$(addr coordinator)" --action \
  "{\"SetCompliance\":{\"registry\":\"$REG\",\"min_level\":1,\"payees\":true}}"
send compliance_approved approver "$TRE" approve --approver "$(addr approver)" --id "$LAST_OUT"

PROJECT=$(hash_of "demo-project-comedor")
LINE=$(hash_of "demo-line-alimentos")
SOURCE=$(hash_of "demo-source-donaciones")
send budget_proposed coordinator "$TRE" propose --proposer "$(addr coordinator)" --action \
  "{\"SetBudget\":{\"project\":\"$PROJECT\",\"line\":\"$LINE\",\"source\":\"$SOURCE\",\"chart\":\"CO_PUC\",\"account\":\"5135\",\"currency\":\"XLM\",\"amount\":\"500000000\"}}"
send budget_approved approver "$TRE" approve --approver "$(addr approver)" --id "$LAST_OUT"

step "4. Donations"
send verified_donor_funds donor "$TRE" fund --from "$(addr donor)" --project "$PROJECT" \
  --source "$SOURCE" --amount 200000000
refuse unverified_donor_refused 17 stranger "$TRE" fund --from "$(addr stranger)" \
  --project "$PROJECT" --source "$SOURCE" --amount 200000000

step "5. Payments"
payment() { # payment <to> <amount> <receipt>
  echo "{\"Pay\":{\"project\":\"$PROJECT\",\"line\":\"$LINE\",\"source\":\"$SOURCE\",\"to\":\"$1\",\"amount\":\"$2\",\"chart\":\"CO_PUC\",\"account\":\"513595\",\"receipt_hash\":\"$(hash_of "$3")\",\"reference\":\"$(hash_of "ref-$3")\"}}"
}
send payment_to_verified_supplier_proposed coordinator "$TRE" propose --proposer "$(addr coordinator)" \
  --action "$(payment "$(addr supplier)" 50000000 "invoice-1-$prefix")"
send payment_to_verified_supplier_approved approver "$TRE" approve --approver "$(addr approver)" --id "$LAST_OUT"
refuse payment_to_unverified_refused 19 coordinator "$TRE" propose --proposer "$(addr coordinator)" \
  --action "$(payment "$(addr unverified)" 50000000 "invoice-2-$prefix")"

step "6. The council revokes the donor"
send council_revoke_proposed council1 "$REG" propose --proposer "$(addr council1)" --action \
  "{\"Revoke\":{\"subject\":\"$(addr donor)\",\"kind\":\"Kyc\"}}"
send council_revoke_approved council2 "$REG" approve --approver "$(addr council2)" --id "$LAST_OUT"
refuse revoked_donor_refused 17 donor "$TRE" fund --from "$(addr donor)" --project "$PROJECT" \
  --source "$SOURCE" --amount 100000000
refuse revoked_donor_not_reattested 14 verifier "$REG" attest --verifier "$(addr verifier)" \
  --subject "$(addr donor)" --claim "$(claim Kyc "$(hash_of "demo-donor-$prefix")" "evidence-donor-2-$prefix")"

step "Record in deployments/$NET.json"
node - "deployments/$NET.json" "$REG" "$TRE" "$XLM" "$(git rev-parse --short HEAD)" \
  "$(stellar contract info meta --wasm "$REG_WASM" 2>/dev/null | sed -n 's/.*event_schema: //p')" \
  "$(addr council1)" "$(addr council2)" "$(addr coordinator)" "$(addr approver)" "$(addr verifier)" \
  "$NIT_REF" "$REG_WASM" "$TRE_WASM" "${evidence[@]}" <<'JS'
const fs = require("fs");
const sha256 = (file) => require("crypto").createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const [path, reg, tre, xlm, commit, schema, c1, c2, coord, appr, verifier, nitRef, regWasm, treWasm, ...ev] =
  process.argv.slice(2);
const m = JSON.parse(fs.readFileSync(path, "utf8"));
const today = new Date().toISOString().slice(0, 10);
const evidence = Object.fromEntries(ev.map((e) => [e.slice(0, e.indexOf("=")), e.slice(e.indexOf("=") + 1)]));
const retire = (name) => {
  const old = m.contracts[name];
  if (old && old.contract_id) {
    m.retired = m.retired || {};
    m.retired[`${name}-${old.source_commit}`] = { ...old, superseded_by: name === "identity-registry" ? reg : tre };
  }
};
retire("identity-registry");
retire("budget-treasury-kyc-demo");
m.contracts["identity-registry"] = {
  contract_id: reg,
  wasm_hash: sha256(regWasm),
  source_commit: commit,
  deployed_at: today,
  admins: [c1, c2],
  verifiers: { [verifier]: { kyc: true, kyb: true, max_level: 2, home_domain: "kyc.example.org" } },
  event_schema: schema,
  build_verified: false,
  purpose: "Demo registry of scripts/demo-identity.sh. Council, verifier and subjects are throwaway testnet identities.",
};
m.contracts["budget-treasury-kyc-demo"] = {
  contract_id: tre,
  wasm_hash: sha256(treWasm),
  source_commit: commit,
  version: "0.5.0",
  deployed_at: today,
  admins: [coord, appr],
  token: xlm,
  token_symbol: "XLM",
  compliance: { registry: reg, min_level: 1, payees: true },
  foundation_kyb_subject_ref: nitRef,
  foundation_nit: "900123456-8 (demo, made up)",
  build_verified: false,
  purpose: "Demo treasury of a foundation that accepts only verified donors and pays only verified payees (scripts/demo-identity.sh).",
  evidence,
};
fs.writeFileSync(path, JSON.stringify(m, null, 2) + "\n");
JS

step "Done"
echo "  identity-registry        $REG"
echo "  budget-treasury (demo)   $TRE"
echo "  Check anyone:  (cd examples/identity-check && npm run check -- <G... or C...> --treasury $TRE)"
