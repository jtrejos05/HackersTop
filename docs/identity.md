# Identity: KYC for donors, KYB for foundations

**Identifier:** `identity-registry/1` · **Status:** Draft 1 · **Date:** 2026-12-03 ·
**Reference implementation:** [`contracts/identity-registry`](../contracts/identity-registry) and
[`services/sep12-kyc-server`](../services/sep12-kyc-server) · **Decision:**
[ADR 0004](adr/0004-kyc-kyb-attestations.md)

Proof of Spend proves what money bought. It does not prove who gave the money, or that the
organisation receiving it exists: "binding an address to a real person happens off the ledger"
(see the [known limits](../README.md#known-limits)). This document closes that gap without
putting personal data on a public ledger. It answers two questions:

1. **How does a foundation know who donates?** A donor completes KYC (a person) or KYB (a
   company) with an accredited verifier over SEP-12. The verifier attests the donor's address in
   `identity-registry`. A treasury with a compliance policy refuses `fund` from any address
   without a valid attestation.
2. **How does a donor know the foundation is real?** The foundation completes KYB the same way.
   The verifier attests both its representative's account and its `budget-treasury` contract,
   after checking on chain that the representative is an admin of that treasury. The attestation
   carries a hash of the foundation's registration number (its NIT in Colombia), which any donor
   can recompute from public records.

## 1. Roles

| Party | What it does | Where |
|---|---|---|
| Council | Two or more admins who accredit and remove verifiers. Every change needs a second admin | `identity-registry` proposals |
| Verifier | A KYC/KYB provider (an anchor, a compliance firm, a fiduciary). Runs a SEP-10 + SEP-12 server, reviews files, and attests or revokes on chain with its own key | `attest`, `revoke` |
| Donor | Authenticates with SEP-10, sends SEP-9 fields over SEP-12, then funds treasuries | `fund` |
| Foundation | Its representative completes KYB and names its treasury; its admins decide whether the treasury requires verified donors | `SetCompliance` proposal |
| Anyone | Reads whether an address is verified, by whom, until when, and checks a foundation's registration number against its `subject_ref` | `is_verified`, `status`, `attestation` |

Truway runs no verifier role in the contracts, just as it holds no role in a treasury.

## 2. Flow

```
Donor or foundation representative (wallet)
  │ 1. SEP-10: sign a challenge → JWT
  │ 2. SEP-12: GET /customer?type=donor → fields needed (SEP-9)
  │ 3. SEP-12: PUT /customer → automatic checks → PROCESSING
  ▼
Verifier (SEP-12 server)            personal data and documents stay here
  │ 4. Two compliance officers approve → ACCEPTED
  │ 5. attest(verifier, subject, {kind, level, subject_ref, evidence_hash, expires_at})
  ▼
identity-registry ──── identity_attested ────► wallets, explorers, auditors
  ▲
  │ 6. is_verified(from, Kyc|Kyb, min_level)
budget-treasury.fund(from, ...)   ── DonorNotVerified (#17) if not
```

A donor's wallet finds what it needs on chain: `budget-treasury.compliance()` returns the
registry and the level required; `identity-registry.verifier(addr)` returns each verifier's
`home_domain`, whose `stellar.toml` (SEP-1) lists `KYC_SERVER` and `WEB_AUTH_ENDPOINT`.

## 3. SEP-12 customer types

The reference server offers four types. The type fixes the kind and the level of the
attestation.

| `type` | Kind | Level | SEP-9 fields |
|---|---|---|---|
| `donor` | `Kyc` | 1 | `first_name`, `last_name`, `email_address`, `birth_date`, `address_country_code`, `id_type`, `id_number`, `id_country_code`, and the declarations |
| `donor-enhanced` | `Kyc` | 2 | the above, plus `photo_id_front`, `photo_id_back` (and optionally `photo_proof_residence`) |
| `organization` | `Kyb` | 1 | `organization.name`, `organization.registration_number`, `organization.address_country_code`, `organization.registered_address`, `organization.email`, `beneficial_owners`, the declarations, optional `organization.website` and `stellar_treasury` |
| `organization-enhanced` | `Kyb` | 2 | the above, plus `organization.director_name`, `organization.shareholder_name`, `organization.photo_incorporation_doc` |

The declarations are `funds_origin` (and `funds_origin_detail`), `pep` (and `pep_role`) and
`data_consent`; with `beneficial_owners` they are not SEP-9 fields either, and SEP-12 allows a
server to ask for its own. A high-risk file (sanctions or watchlist match, PEP, FATF
call-for-action country) is accepted only with an enhanced type.

`stellar_treasury` is not a SEP-9 field: it names the `budget-treasury` contract (`C...`) of the
organisation, which is attested too when the authenticated account is one of its admins.

SEP-12 statuses map to the ledger as follows: `NEEDS_INFO`, `PROCESSING` and `REJECTED` stay
off the ledger; `ACCEPTED` produces an attestation; deleting the customer (`DELETE /customer`)
revokes it with reason `erased`.

## 4. What goes on the ledger

Only addresses, hashes, levels and timestamps. Never a name, an id number or a document.

| Field | Type | Meaning |
|---|---|---|
| `subject` | `Address` | The donor's account, the representative's account, or the treasury contract |
| `kind` | `IdentityKind` | `Kyc` (a person) or `Kyb` (an organisation) |
| `level` | `u32` | `1` basic, `2` enhanced |
| `verifier` | `Address` | The accredited verifier that signed the attestation |
| `subject_ref` | `BytesN<32>` | See below |
| `evidence_hash` | `BytesN<32>` | SHA-256 of the canonical JSON of the verifier's review record (fields, document hashes, warnings, the approving officers, date and a random salt). The verifier shows the record to auditors, who recompute the hash |
| `issued_at`, `expires_at`, `revoked_at` | `u64` | Ledger timestamps. At most two years of validity (`MAX_VALIDITY_SECS`) |
| `revoked_by_council` | `bool` | The council revoked it (`Revoke` proposal), not its verifier |

**`subject_ref` for an organisation** is public on purpose:

```
sha256("kyb:" + <ISO 3166-1 alpha-3 country> + ":" + <canonical registration number>)
```

In Colombia the canonical registration number is the NIT without dots and without its check
digit (`kyb:COL:900123456`). Any donor can look a foundation up in RUES or the RUT, compute the
hash and compare:

```bash
printf 'kyb:COL:900123456' | shasum -a 256
stellar contract invoke --id <REGISTRY> --network testnet -- \
  attestation --subject <TREASURY_C...> --kind '"Kyb"'
```

**`subject_ref` for a person** is an HMAC under a key only the verifier holds:

```
hmac-sha256(verifier_key, "kyc:" + <country> + ":" + <id type> + ":" + <id number>)
```

A plain hash of a Colombian cédula could be reversed by trying every number, so it is never
used. The HMAC still lets the verifier notice one person behind several accounts.

## 5. Events

Declared in the contract meta as `event_schema = identity-registry/1`. Topics are the event
name followed by the fields marked as topics; data is a map of the other fields.

| Event | Topics | Data | Emitted when |
|---|---|---|---|
| `identity_attested` | `subject` | `kind`, `level`, `verifier`, `subject_ref`, `evidence_hash`, `expires_at` | A verifier attests a subject, or attests it again |
| `identity_revoked` | `subject` | `kind`, `revoked_by`, `reason` | A verifier or the council revokes an attestation. `reason`: `fraud`, `sanctions`, `docs_exp`, `erased`, `updated` (the subject sent new data, back to review), `rejected`, `council` (also blocks the subject) |
| `identity_unblocked` | `subject` | `kind` | The council lifts the block its `Revoke` left; verifiers may attest the subject again |
| `verifier_accredited` | `verifier` | `kyc`, `kyb`, `max_level`, `home_domain` | The council accredits a verifier or changes its accreditation |
| `verifier_removed` | `verifier` | | The council removes a verifier; its attestations stop counting |
| `admin_added`, `admin_removed` | `admin` | | The council changes |
| `proposal_created` | `id` | `proposer`, `kind` (`accredit`, `rm_verif`, `add_admin`, `rm_admin`, `revoke`, `unblock`, `upgrade`) | An admin opens a proposal |
| `proposal_executed` | `id` | `kind`, `proposer`, `approver` | A second admin approves it |
| `proposal_rejected` | `id` | `rejected_by` | An admin rejects it |
| `contract_upgraded` | `proposal_id` | `wasm_hash`, `proposer`, `approver` | Right before the code is replaced |

`budget-treasury` adds one governance event, outside `proof-of-spend/1`:

| Event | Topics | Data | Emitted when |
|---|---|---|---|
| `compliance_set` | `proposal_id` | `registry` (`None` when lifted), `min_level`, `payees`, `proposer`, `approver` | Two members change who may fund the treasury, and whether payees must be verified too |

## 6. Invariants

`identity-registry` guarantees:

1. Only an accredited verifier attests, only for the kinds it is accredited for, at a level
   between 1 and its `max_level`, and never for its own address.
2. Every attestation has a non-zero `subject_ref` and `evidence_hash`, and expires within two
   years.
3. `is_verified` is true only while the attestation is not expired, not revoked, at or above the
   level asked, and its verifier is still accredited for that kind. The level counted is never
   above the verifier's current `max_level`: lowering an accreditation lowers what it attested.
4. Only the issuing verifier, or the council by proposal, revokes an attestation. A council
   revocation also blocks the subject for that kind: no verifier attests it again until the
   council approves an `Unblock` (`BlockedByCouncil`).
   A verifier's revocation binds the other verifiers: until the revoked attestation would have
   expired, only the verifier that revoked it attests the subject again
   (`RevokedByAnotherVerifier`). The council can take the case over with `Revoke` and then
   `Unblock`, which lets any accredited verifier attest it.
5. An attestation stays on the ledger until it expires, as far as the network's maximum TTL
   allows, and every `is_verified` that answers yes extends it again.
6. Every change to the council or the verifiers is proposed by one admin and approved by
   another, and the council keeps at least two admins.

`budget-treasury` guarantees, when a compliance policy is set:

7. `fund` accepts money only from an address that the policy's registry verifies as `Kyc` or
   `Kyb` at `min_level` or above.
8. The policy is set or lifted only by an admin proposal approved by another admin, and is
   public as `compliance_set`.
9. With `payees` in the policy, `Pay` sends money only to an address that the registry verifies
   as `Kyc` or `Kyb` at `min_level` or above, checked when the payment is proposed and again when
   it is approved (`PayeeNotVerified`).

## 7. What this does not prove

- That the verifier did its job. Accreditation is a trust decision of the council; the
  `evidence_hash` lets an auditor check after the fact.
- That money did not come from a verified account acting for someone else.
- Anything about donors of treasuries without a policy, or about payees when the policy leaves
  them out. Expenses paid off the ledger name their payee only by hash (`payee_ref`), so the
  payee check covers on-ledger payments (`Pay.to`) only.
- Payments from shared (custodial) accounts identified by a SEP-10 memo: the reference server
  accepts them off chain but does not attest the shared account.

## 8. Privacy

- The ledger holds no personal data; the verifier holds it, under Ley 1581 de 2012 in Colombia
  (or GDPR), encrypted at rest (AES-256-GCM), and erases it on `DELETE /customer`.
- An attestation reveals that an address was verified by a given verifier at a given level.
  Donors who need more privacy can donate through a treasury without a policy.
- `GET /customer` never echoes submitted values, only which fields were received and their
  status. `GET /customer/certificate` returns the account's own name and id, for its donation
  certificate.
- The customer's authorization (Ley 1581) is recorded with its version and date, and sealed in
  the evidence record.
- The review queue shows no personal data; every opening of a file, view of a document or of the
  evidence, and every decision is recorded in a hash-chained access log the officers can read.

## Changelog

- **Draft 1 (2026-12-03):** first version.
- **Draft 2 (2026-12-05):** a verifier can no longer replace another verifier's revoked
  attestation (`revoked_by_council`, `RevokedByAnotherVerifier`); the reference verifier attests
  only after two officers approve.
- **Draft 3 (2026-12-05):** declarations (origin of funds, PEP, data authorization), beneficial
  owners, risk rating with enhanced due diligence, access log; the evidence record carries
  `risk` and `consent`.
