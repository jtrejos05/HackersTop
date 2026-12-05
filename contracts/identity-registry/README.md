# identity-registry

KYC/KYB attestations for [Proof of Spend](../../docs/proof-of-spend.md) treasuries, specified in
[Identity](../../docs/identity.md) (`identity-registry/1`, declared in the contract meta as
`event_schema`). Decision: [ADR 0004](../../docs/adr/0004-kyc-kyb-attestations.md).

Accredited verifiers, KYC/KYB providers that run a SEP-12 server, attest that a donor (KYC) or
a foundation and its treasury (KYB) were verified. Treasuries ask `is_verified` before accepting
funds, and donors ask it before giving. The ledger holds addresses, hashes, levels and dates;
personal data stays with the verifier.

## Roles

| Role | Can | Cannot |
|---|---|---|
| Admin (council) | Propose and approve, with a second admin: accredit or remove verifiers, add or remove admins, revoke any attestation, upgrade | Attest; approve their own proposal |
| Verifier | Attest subjects within its accreditation; revoke its own attestations | Attest its own address; revoke another verifier's attestations; replace another verifier's revoked attestation before it would have expired |
| Anyone | Read every attestation and its status | Change anything |

## Interface

| Function | What it does |
|---|---|
| `__constructor(admins)` | Creates the registry with at least two distinct admins |
| `attest(verifier, subject, claim)` | Records `claim = {kind, level, subject_ref, evidence_hash, expires_at}` for `subject`, replacing an earlier one of the same kind |
| `revoke(verifier, subject, kind, reason)` | Revokes an attestation the verifier issued |
| `propose(proposer, action)` | `AccreditVerifier`, `RemoveVerifier`, `AddAdmin`, `RemoveAdmin`, `Revoke` (also blocks the subject), `Unblock`, `Upgrade` |
| `approve(approver, id)`, `reject(admin, id)` | Decide a proposal |
| `is_verified(subject, kind, min_level)` | True while valid: not expired, not revoked, level reached (capped at the verifier's current `max_level`), verifier still accredited. A yes keeps the attestation on the ledger |
| `is_blocked(subject, kind)` | True while a council revocation blocks new attestations |
| `status(subject, kind)` | `None`, `Verified`, `Expired`, `Revoked` or `VerifierRemoved` |
| `attestation`, `verifier`, `verifiers`, `admins`, `proposal` | Reads |

## Rules enforced on chain

| Rule | Error |
|---|---|
| Only admins propose and decide; only accredited verifiers attest | `Unauthorized` (1) |
| The approver is not the proposer | `SelfApproval` (2) |
| The council keeps at least two admins, from construction on | `QuorumLost` (5) |
| At most 16 admins (`MAX_ADMINS`) and 32 verifiers (`MAX_VERIFIERS`) | `TooManyAdmins` (6), `TooManyVerifiers` (7) |
| A verifier attests only the kinds it is accredited for | `KindNotAccredited` (8) |
| Levels are 1 (basic) or 2 (enhanced), up to the verifier's `max_level` | `InvalidLevel` (9) |
| An attestation expires in the future, within two years | `InvalidExpiry` (10) |
| `subject_ref` and `evidence_hash` are not zero | `EvidenceRequired` (11) |
| A verifier never attests itself | `SelfAttestation` (12) |
| An accreditation allows KYC, KYB or both | `InvalidAccreditation` (13) |
| A subject the council revoked is attested again only after the council unblocks it | `BlockedByCouncil` (14) |
| A verifier's revocation binds the other verifiers until the revoked attestation would have expired; only its own verifier, or the council with `Revoke` and then `Unblock`, attests the subject again before that | `RevokedByAnotherVerifier` (15) |

Error codes are part of the interface and are never renumbered.

## Use it from a treasury

`budget-treasury` calls the registry through `truway_common::identity::IdentityRegistryClient`,
so it does not depend on this crate. Two admins of the treasury set the policy:

```bash
stellar contract invoke --id <TREASURY> --source admin1 --network testnet -- \
  propose --proposer <ADMIN1> --action '{"SetCompliance":{"registry":"<REGISTRY>","min_level":1,"payees":true}}'
stellar contract invoke --id <TREASURY> --source admin2 --network testnet -- \
  approve --approver <ADMIN2> --id <PROPOSAL_ID>
```

From then on `fund` fails with `DonorNotVerified` (17) for donors without a valid `Kyc` or `Kyb`
attestation at that level, and, with `"payees":true`, `Pay` fails with `PayeeNotVerified` (19)
for recipients without one. Use `"payees":false` to check donors only.

## Build, test and deploy

```bash
cargo test -p identity-registry   # every rule above and the event format
./scripts/build.sh                # target/wasm32v1-none/release/identity_registry.wasm
stellar contract deploy --wasm target/wasm32v1-none/release/identity_registry.wasm \
  --source <identity> --network testnet -- --admins '["<G...>","<G...>"]'
```

Then accredit the verifier that runs [`services/sep12-kyc-server`](../../services/sep12-kyc-server)
with an `AccreditVerifier` proposal and a second admin's approval.
