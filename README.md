# Truway Soroban Contracts

[![CI](https://github.com/truway-xyz/soroban-contracts/actions/workflows/ci.yml/badge.svg)](https://github.com/truway-xyz/soroban-contracts/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Docs](https://img.shields.io/badge/docs-truway.gitbook.io-1E42D8.svg)](https://truway.gitbook.io/docs)

Proof of Spend for [Truway](https://truway.xyz): an open standard for budget execution on
Stellar, and the contract that implements it. Truway traces how funds are budgeted, distributed
and spent down to the last mile; these contracts keep that record on Stellar, where any funder,
auditor or public official can check it without asking Truway.

> **Status: pre-release, testnet only.** `budget-treasury` runs on testnet (see
> [`deployments/testnet.json`](deployments/testnet.json)). Interfaces may change before `v1.0.0`.

## Proof of Spend

A payment on Stellar proves that money moved. [Proof of Spend](docs/proof-of-spend.md)
(`proof-of-spend/1`) proves what it bought: against which budget line, from which funder, booked
to which account, backed by which document and approved by whom. Any contract can implement it,
and anyone can rebuild a budget execution report or a general ledger from the events alone.

## Contracts

| Contract | Status | What it does | Reference |
|---|---|---|---|
| `budget-treasury` | Active, testnet | Reference implementation of Proof of Spend: budget lines per funder, expenses and payments with two signers and a supporting document; optionally, only verified donors | [README](contracts/budget-treasury/README.md) |
| `identity-registry` | New, not deployed | KYC/KYB attestations: accredited SEP-12 verifiers attest donors and foundations, with no personal data on the ledger | [README](contracts/identity-registry/README.md) |
| `fund-tracker` | Legacy | Budget allocated to each project, attested by the platform | [README](contracts/fund-tracker/README.md) |
| `expense-anchor` | Legacy | Expenses anchored by the platform with the hash of their receipt | [README](contracts/expense-anchor/README.md) |
| `sbt-badge` | Legacy | Non-transferable reputation badges | [README](contracts/sbt-badge/README.md) |

Legacy contracts follow the server-attested model of ADR 0002, superseded by
[ADR 0003](docs/adr/0003-members-sign-proof-of-spend.md). They get no new deployments and will be
removed once the platform no longer calls them.

## Know your donor, know your foundation

[Identity](docs/identity.md) answers two questions with SEP-12 and on-chain attestations
([ADR 0004](docs/adr/0004-kyc-kyb-attestations.md)):

- **How does a foundation know who donates?** Donors complete KYC (or KYB for a company) with an
  accredited verifier, which attests their address in `identity-registry`. A treasury whose
  admins set a compliance policy refuses funds from anyone else.
- **How does a donor know the foundation is real?** The foundation completes KYB and its
  treasury contract is attested, with a hash of its NIT anyone can recompute from public records.
- **How does a funder know who gets paid?** With `payees` in its policy, the treasury pays only
  suppliers the registry verifies.

The reference verifier is [`services/sep12-kyc-server`](services/sep12-kyc-server): SEP-10
authentication, SEP-12 customer files with SEP-9 fields, NIT check digits, officer review and
on-chain attestation. [`examples/identity-check`](examples/identity-check) checks any address
against the registry and a treasury's policy, without an account.

## How it fits together

```
Organisation members (admins, approvers, field operators)
  │  each signs with their own key
  ▼
Truway platform (closed source)
  │  builds transactions, stores documents; deploys but is never a member
  ▼
budget-treasury   propose · approve · reject · fund        (one instance per organisation)
  │
  └── Proof of Spend events ──► funders, auditors, oversight bodies, public explorer
```

Every budget line, expense, payment, membership change and upgrade is proposed by one member and
approved by a different one. By design Truway cannot move funds, approve or upgrade: it is never a
member. Details in [`docs/architecture.md`](docs/architecture.md).

> **On testnet today**, while per-person signing is being built, the members of the demo instance
> are demo signers whose keys the platform holds ([ADR 0003](docs/adr/0003-members-sign-proof-of-spend.md),
> point 4). They are labelled as such in the app and are never used on mainnet.

## Verify a record

No account and no permission are needed. With the [Stellar CLI](https://developers.stellar.org/docs/tools/cli):

```bash
# 1. The contract claims to follow Proof of Spend
stellar contract info meta --contract-id <CONTRACT_ID> --network testnet   # event_schema = proof-of-spend/1

# 2. The supporting document is the one that was approved
shasum -a 256 invoice.pdf                                                   # compare with receipt_hash in the event

# 3. That document backs exactly one record
stellar contract invoke --id <CONTRACT_ID> --network testnet -- receipt_use --receipt_hash <HASH>
```

The current instance is listed in [`deployments/testnet.json`](deployments/testnet.json). The
[documentation site](https://truway.gitbook.io/docs/desarrolladores/arquitectura) has the
architecture, signing and deployment diagrams. To find
events, check the WASM against its source and read the approvals, follow
[`docs/verification-spec.md`](docs/verification-spec.md).

## Known limits

Published on purpose, so nobody has to discover them in the code.

- **A supporting document is single use within one treasury**, not across treasuries. Each
  organisation has its own instance, so the same invoice could be filed in two organisations. A
  shared registry is planned (see the roadmap).
- **`receipt_hash` identifies the file, not the invoice.** Two photos of the same paper invoice
  hash differently. The shared registry will also index electronic invoices by their tax
  authority identifier (the CUFE in Colombia).
- **An expense paid outside the ledger is attested, not proven.** `RecordExpense` proves that two
  members approved it, against which budget line and with which document; not that the bank
  transfer or cash payment happened. `payment_ref` links the external evidence for auditors.
- **Binding an address to a real person happens off the ledger**, by an accredited verifier.
  The ledger records that it happened (`identity-registry`), and treasuries can require it of
  donors; members and payees are not checked on chain yet.
- **Governance is not final:** one admin approver besides the proposer can add members or
  replace the code; there is no timelock, no proposal expiry and no pause yet. Readers see every
  upgrade through `contract_upgraded`, emitted before the code changes.

Findings and their status: [internal review of 2026-11-07](audits/2026-11-07-budget-treasury-internal-review.md).
It is an internal review, not an independent audit.

## Repository layout

```
.
├── contracts/
│   ├── budget-treasury/  Proof of Spend reference implementation
│   ├── identity-registry/  KYC/KYB attestations (SEP-12 verifiers)
│   └── fund-tracker/, expense-anchor/, sbt-badge/   legacy
├── packages/
│   └── common/           truway-common: TTL policy and identity client shared by every contract
├── services/
│   └── sep12-kyc-server/ Reference SEP-10 + SEP-12 KYC/KYB server (TypeScript)
├── docs/                 Proof of Spend, architecture, events, storage, verification, ADRs
├── deployments/          Contract IDs and WASM hashes per network
├── scripts/              Build, deploy and bindings scripts
├── bindings/             Generated TypeScript client
├── examples/             Read-only integration examples
└── audits/               Security reviews and their status
```

## Getting started

Requirements:

- Rust through [rustup](https://rustup.rs). The toolchain and the `wasm32v1-none` target are
  pinned in [`rust-toolchain.toml`](rust-toolchain.toml) and install on first use.
- [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 27 (pinned in CI).

```bash
make test    # unit tests for every contract
make lint    # rustfmt and clippy, warnings as errors
make build   # release WASM in target/wasm32v1-none/release/
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Design decisions are recorded as ADRs in
[`docs/adr/`](docs/adr/). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Security

Please do not open public issues for vulnerabilities. See [SECURITY.md](SECURITY.md) for how
to report one, and [`audits/`](audits/) for past reviews.

## Roadmap to mainnet

- [x] `budget-treasury`: two signers on every change, budgets per funding source, single-use
  supporting documents, typed errors, events that follow Proof of Spend
- [x] Testnet deployment under Truway-controlled keys, with the deployer outside the treasury
- [x] Internal review of `budget-treasury` ([report](audits/2026-11-07-budget-treasury-internal-review.md))
- [x] Generated TypeScript client and deploy script
- [x] KYC/KYB of donors and foundations: `identity-registry`, compliance policy in
  `budget-treasury`, reference SEP-12 server ([Identity](docs/identity.md))
- [ ] Testnet deployment of `identity-registry` and an accredited verifier
- [ ] KYB of payees (`Pay.to`) and of treasury members
- [ ] Per-person signing in the platform (no demo signers)
- [ ] Approval by several admins and a timelock for membership and code changes; proposal
  expiry; pause
- [ ] Shared supporting-document registry across treasuries, indexing electronic invoices by
  their tax authority identifier
- [ ] Proof of Spend `v1.0` with public feedback, and a read-only reference indexer
- [ ] Reproducible builds with source verification (SEP-55)
- [ ] Independent security review
- [ ] Mainnet deployment
- [ ] Removal of the legacy contracts

## Use of AI

We use AI coding assistants to draft code, tests and documentation. Every change is reviewed
and tested by the team before merge. Commits written with substantial AI assistance carry a
`Co-Authored-By` trailer.

## Maintainers

[@emanuelbenavile](https://github.com/emanuelbenavile) · [@angel1901](https://github.com/angel1901) ·
[@jairoamayac](https://github.com/jairoamayac)

## License

[Apache-2.0](LICENSE).
