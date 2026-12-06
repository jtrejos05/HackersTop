# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- SEP-12 server: risk-based review. A low-risk person is accepted on submission
  (`AUTO_APPROVE_LOW_RISK`, on by default); organizations and medium or high risk still need two
  officers.

- `identity-registry` 0.1.0 (`identity-registry/1`): KYC/KYB attestations issued by verifiers a
  two-signer council accredits; levels, expiry, revocation, `is_verified` and `status`; no
  personal data on the ledger. Specified in `docs/identity.md`; ADR 0004.
- `budget-treasury` 0.5.0: optional compliance policy (`SetCompliance`, `ClearCompliance`,
  `compliance()`), so `fund` only accepts donors verified by an identity registry;
  `compliance_set` event; errors `DonorNotVerified` (17) and `InvalidPolicy` (18); storage key
  `Compliance`. Without a policy, behaviour is unchanged. With `payees` in the policy, `Pay`
  also requires a verified recipient (error `PayeeNotVerified` (19)); `compliance_set` carries
  `payees`.
- `truway-common`: `IdentityKind` and `IdentityRegistryClient`.
- `services/sep12-kyc-server`: reference SEP-1, SEP-10 and SEP-12 server for donors (KYC) and
  foundations (KYB), with NIT check digits, watchlist screening, officer review, evidence
  records and on-chain attestation of the foundation's treasury.
- TypeScript client for `identity-registry` in `bindings/typescript/identity-registry`.
- `identity-registry`: a council `Revoke` blocks the subject until an `Unblock` proposal
  (`BlockedByCouncil` (14), `identity_unblocked`, `is_blocked`); `is_verified` caps the level at
  the verifier's current `max_level`; attestations stay on the ledger until they expire.
- `services/sep12-kyc-server`: screening against OFAC SDN and the UN consolidated list, from a
  dated snapshot (`sanctions/`, `npm run sanctions:update`), by name and by Colombian cédula or
  NIT; the evidence record names the lists and their dates (`screened_against`).
- `services/sep12-kyc-server`: SEP-10 `client_domain` (the wallet's `SIGNING_KEY` must also sign;
  the JWT carries the domain); the access log's latest hash is anchored on chain every
  `ANCHOR_EVERY_MINUTES`, checked by `GET /access-log/anchor`. The `client_domain` stellar.toml
  is only fetched from public addresses, checked at connection time.
- `apps/identity-web`: «¿Esta fundación es real?» takes a domain, reads the treasury and NIT the
  foundation publishes in its stellar.toml (`deployments/fundacion-demo`), and compares the NIT
  with the KYB on chain.
- `services/sep12-kyc-server`: the review queue names people by their initials only;
  `stellar.toml` adds `VERSION`, the verifier account (`ACCOUNTS`) and a `[DOCUMENTATION]` table
  (`ORG_NAME`, `ORG_URL`, `ORG_DESCRIPTION`, `ORG_OFFICIAL_EMAIL`). `scripts/demo-web.sh` runs
  in dry run, with only Node.js, when the verifier key is missing.
- `services/sep12-kyc-server`: background checks by id number (Policía judicial records,
  Procuraduría disciplinary records) that an officer runs through Verifik (`VERIFIK_TOKEN`) or a
  simulated provider; they need the customer's authorization, are logged, and go into the
  evidence record (`background`). The web app shows them in the review.
- `services/sep12-kyc-server`: due diligence. Declarations of origin of funds and PEP status,
  a versioned data processing authorization recorded with its date, beneficial owners for
  foundations (screened by name and cédula), a risk rating that sends high-risk files to
  enhanced verification without telling the customer why, and a hash-chained access log of who
  opened which file. The review queue no longer carries personal data
  (`GET /admin/customers/:id` opens a file). The evidence record adds `risk` and `consent`.
  `GET /customer/certificate` for the donation certificate.
- `apps/identity-web`: the form asks for the declarations and beneficial owners and moves a
  high-risk donor to enhanced verification; the review shows the risk, the beneficial owners,
  links to Colombian official sources and the access log; donors get a donation certificate
  (art. 125-2 Estatuto Tributario) for each donation.
- `services/sep12-kyc-server`: customer records and uploads are encrypted at rest with
  AES-256-GCM under `DATA_KEY` (new, required); tampered or foreign data is refused.
- `services/sep12-kyc-server`: four eyes. A file is attested only after `APPROVALS` (default 2)
  different officers approve it; new data drops earlier approvals; the evidence record (version
  2) lists the approving officers; `GET /admin/me`. The web app shows the approvals and lets a
  second officer sign in.
- `identity-registry`: a verifier's revocation binds the other verifiers until the revoked
  attestation would have expired (`RevokedByAnotherVerifier` (15)); attestations record
  `revoked_by_council`, and the council can take a case over with `Revoke` and `Unblock`.
- `services/sep12-kyc-server`: new data on an accepted customer revokes its attestations
  (`updated`), and a rejection revokes anything still active.
- `services/sep12-kyc-server`: `npm run e2e:testnet` runs the server against the deployed
  registry and treasury; with `WEB_DIR` it also serves a web app.
- `apps/identity-web` ("Constancia"): Spanish web demo to check a foundation, get verified and
  donate, and review files as a compliance officer. `scripts/demo-web.sh` runs it on testnet.
- `deployments/`: `build_verified` and `build_check` record that the deployed WASM matches the
  CI build; CI prints the WASM hashes in its summary.

- `budget-treasury` 0.4.0, reference implementation of Proof of Spend (`proof-of-spend/1`):
  budget lines per project, line and funding source with an accounting code and a currency;
  `RecordExpense` for expenses paid outside the ledger and `Pay` for payments from funds held in
  the contract; two distinct signers on every change; single-use supporting documents; quorum and
  a cap of 32 members; typed errors; deployed on testnet.
- Proof of Spend Draft 2 (`docs/proof-of-spend.md`), and tests that check emitted events against
  it.
- ADR 0003: members sign, and records follow Proof of Spend.
- Internal review of `budget-treasury` (`audits/2026-11-07-budget-treasury-internal-review.md`).
- `scripts/deploy.sh` and `scripts/generate-bindings.sh`, and the generated TypeScript client in
  `bindings/typescript/budget-treasury`.
- CI checks that the WASM declares `event_schema` and that the bindings are up to date.

### Changed

- `services/sep12-kyc-server`: `OFFICERS` gives each compliance officer a name and a token, and
  the evidence names the token's owner. Replaces `ADMIN_TOKEN` and the `X-Officer` header.
- `services/sep12-kyc-server`: accepting a foundation is all or nothing. If its treasury cannot
  be attested, the representative's attestation is revoked (`aborted`) and the file stays in
  review.
- `soroban-sdk` 23.0.0 to 29.0.1, matching the protocol mainnet runs; Stellar CLI 27 in CI.
- Architecture, events, storage and verification documents describe `budget-treasury`.

### Deprecated

- `fund-tracker`, `expense-anchor` and `sbt-badge`: superseded by `budget-treasury` (ADR 0003,
  which supersedes ADR 0002). No new deployments.

### Earlier in this release

- `fund-tracker`, `expense-anchor` and `sbt-badge`, imported from the Truway platform with the
  fixes from the 2026-06-30 internal review: one-time `initialize`, admin checks on writes,
  input validation, events on every write, TTL extension on every write, immutable expense
  records and in-place `upgrade`.
- `truway-common` crate with the storage TTL policy shared by every contract.
- Cargo workspace with shared package metadata and dependency versions, and a pinned toolchain.
- CI: formatting, lints, tests and release WASM builds.
- Documentation: per-contract references, architecture decision records, audit history and
  deployment manifests.
