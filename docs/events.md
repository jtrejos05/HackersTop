# Events

## `budget-treasury`

The events of `budget-treasury` are specified by the open standard
[Proof of Spend](proof-of-spend.md), section 5: names, topics, data fields, units and when each
one is emitted. The tests `events_follow_the_standard` and `governance_events_follow_the_standard`
in [`test.rs`](../contracts/budget-treasury/src/test.rs) check the emitted events against that
section.

| Group | Events |
|---|---|
| Execution | `project_funded`, `budget_set`, `expense_recorded`, `payment_executed` |
| Governance | `proposal_created`, `proposal_executed`, `proposal_rejected`, `member_added`, `member_removed`, `contract_upgraded` |

Readers must ignore events from contracts whose meta does not declare
`event_schema = proof-of-spend/1`.

`budget-treasury` also emits `compliance_set` when two members change who may fund it. It is
not part of `proof-of-spend/1` and is specified in [Identity](identity.md), section 5.

## `identity-registry`

Specified in [Identity](identity.md), section 5, and declared as
`event_schema = identity-registry/1`. The test `events_follow_the_spec` in
[`test.rs`](../contracts/identity-registry/src/test.rs) checks them.

| Group | Events |
|---|---|
| Identity | `identity_attested`, `identity_revoked` |
| Governance | `verifier_accredited`, `verifier_removed`, `admin_added`, `admin_removed`, `proposal_created`, `proposal_executed`, `proposal_rejected`, `contract_upgraded` |

## Legacy contracts

Superseded by [ADR 0003](adr/0003-members-sign-proof-of-spend.md). Listed for readers of
existing records only.

| Contract | Event | Topics |
|---|---|---|
| `fund-tracker` | `FundAllocated` | `("fund_allocated", project_id)` |
| `expense-anchor` | `ExpenseAnchored` | `("expense_anchored", project_id)` |
| `sbt-badge` | `BadgeMinted` | `("badge_minted", badge_type)` |
| `sbt-badge` | `BadgeRevoked` | `("badge_revoked",)` |
