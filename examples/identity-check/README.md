# identity-check

Checks, without an account, whether an address is verified in
[`identity-registry`](../../contracts/identity-registry/README.md) and what a treasury's
compliance policy lets it do: fund (`DonorNotVerified`) and, when the policy covers payees, be
paid (`PayeeNotVerified`). Calls are simulated against Stellar RPC: nothing is signed or sent.

```bash
cd examples/identity-check
npm install

# A donor, against a registry
npm run check -- <G...> --registry <REGISTRY_C...>

# A donor or a supplier, against a treasury: its policy names the registry
npm run check -- <G...> --treasury <TREASURY_C...>
```

```
Registry CB...
GD...
  KYC (person): verified at level 1 (basic) until 2027-12-03, by GV...
  KYB (organisation): not verified
Treasury CC...
  Requires verified donors at level 1 (basic) and verified payees.
  May fund: yes
  May be paid: yes
```

A donor's wallet can run the same check on the treasury itself, which the foundation's verifier
attests as `Kyb`: `npm run check -- <TREASURY_C...> --registry <REGISTRY_C...>`.

Use `--network mainnet --rpc-url <URL>` on mainnet. A treasury deployed before compliance
policies (`budget-treasury` < 0.5.0) is reported as open to anyone.

The decision rules live in [`src/report.ts`](src/report.ts) and mirror the contracts:
`is_verified` counts an attestation only while it is `Verified` and at the level asked, and a
treasury accepts `Kyc` or `Kyb`. `npm test` checks them offline.
