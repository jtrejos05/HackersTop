# budget-treasury

Reference implementation of [Proof of Spend](../../docs/proof-of-spend.md) (`proof-of-spend/1`),
declared in the contract meta as `event_schema`.

Budget execution as a contract. Budget lines are set per project, line and funding source, each with
an accounting code and a currency. Expenses paid outside the ledger are recorded against them, and
money held on the ledger is paid against them, always with a supporting document and a second
person's approval.

## Roles

| Role | Propose | Approve or reject |
|---|---|---|
| `Admin` | Any action | Any proposal |
| `Approver` | No | Budgets, expenses and payments |
| `Operator` | Expenses and payments | Only to withdraw their own proposal |

A proposal is never approved by the member who proposed it. Membership and code changes need an
admin approver. Truway deploys the contract but is not a member. Every action is validated when
proposed and again when approved.

## Interface

| Function | What it does |
|---|---|
| `__constructor(admins, token, token_symbol)` | Creates the treasury with at least two distinct admins of the organisation and its asset |
| `fund(from, project, source, amount)` | Moves funds in, earmarked for a project by a funding source; with a compliance policy, only from verified donors |
| `propose(proposer, action)` | `SetBudget`, `RecordExpense`, `Pay`, `AddMember`, `RemoveMember`, `Upgrade`, `SetCompliance`, `ClearCompliance` |
| `approve(approver, id)` | Approves and executes a proposal |
| `reject(member, id)` | Rejects a pending proposal or withdraws one's own |
| `line(project, line, source)`, `funds(project, source)`, `receipt_use`, `proposal`, `role`, `members`, `token`, `token_symbol`, `compliance` | Reads |

## Rules enforced on chain

| Rule | Error |
|---|---|
| Only members act, each within their role | `Unauthorized` (1) |
| The approver is not the proposer | `SelfApproval` (2) |
| An expense or payment never exceeds what is left in its line for its funder | `BudgetExceeded` (5) |
| A payment never exceeds the funds its source holds for the project | `InsufficientFunds` (6) |
| A budget is never set below what was spent | `BudgetBelowPaid` (9) |
| An expense or payment books to the chart of its line | `ChartMismatch` (10) |
| The treasury keeps an admin and two members able to approve, from construction and when a role changes | `QuorumLost` (11) |
| A supporting document backs only one expense or payment | `ReceiptAlreadyUsed` (13) |
| Every expense and payment has a supporting document | `ReceiptRequired` (14) |
| Payments use lines in the treasury asset | `CurrencyMismatch` (15) |
| At most 32 members (`MAX_MEMBERS`) | `TooManyMembers` (16) |
| With a compliance policy, donors hold a valid KYC or KYB attestation at the required level | `DonorNotVerified` (17) |
| A compliance policy has a level of 1 or 2 and a registry other than the treasury | `InvalidPolicy` (18) |
| With `payees` in the policy, the recipient of a payment holds a valid KYC or KYB attestation at the required level | `PayeeNotVerified` (19) |

Error codes are part of the interface and are never renumbered.

### Verified donors (KYC/KYB)

Two admins may require that every donor be verified, by approving
`SetCompliance({registry, min_level, payees})`. `fund` then asks the
[`identity-registry`](../identity-registry) whether `from` holds a valid `Kyc` (person) or `Kyb`
(company) attestation at `min_level` or above, and refuses with `DonorNotVerified` otherwise.
`ClearCompliance` lifts the requirement. Both are admin-only, like membership changes, and are
public as `compliance_set`. Without a policy, anyone may fund, as before. Donors check that the
foundation is real through the KYB attestation of the treasury itself. See
[Identity](../../docs/identity.md).

With `payees: true`, the policy also covers where the money goes: `Pay` sends funds only to a
recipient the registry verifies the same way, and refuses with `PayeeNotVerified` otherwise. The
check runs when the payment is proposed and again when it is approved, so a supplier whose
attestation is revoked in between is not paid. Expenses paid off the ledger are not checked:
they name their payee only by hash.

### Vetoes

Any member who may decide a proposal may also reject it. One approver can therefore stop any
budget, expense or payment, and one admin can stop any membership or code change. This is
intended: spending needs two people to agree, and stopping it needs only one. A rejected proposal
can be proposed again; every rejection is public as `proposal_rejected`.

## Known limitations (planned before mainnet)

Membership and code changes need one admin approver besides the proposer, not several; there is
no proposal expiry and no pause yet. See the
[internal review](../../audits/2026-11-07-budget-treasury-internal-review.md) (BT-07 to BT-09).

## Verified builds

Releases are built and attested by GitHub (`.github/workflows/release.yml`, SEP-55): the WASM
carries `source_repo` in its meta, and explorers such as Stellar Lab and Stellar Expert match the
deployed hash with the attestation and the commit it was built from. Deploy only the WASM attached
to a release (`scripts/deploy.sh --wasm <file> --release <tag>`); a local build has a different
hash and does not verify.

## Build, test and deploy

```bash
cargo test -p budget-treasury     # every rule above, event conformance, and funding against a real identity-registry
./scripts/build.sh                # release WASM, protocol 29
./scripts/generate-bindings.sh    # TypeScript client in bindings/typescript/budget-treasury
./scripts/deploy.sh testnet --source <identity> --admin <G...> --admin <G...> \
  --token <C...> --symbol USDC    # records the instance in deployments/testnet.json
```

Deployed instances are listed in [`deployments/`](../../deployments/).
