# 4. Donors and foundations are verified by accredited SEP-12 verifiers, attested on chain

- **Status:** Accepted
- **Date:** 2026-12-03
- **Related:** [ADR 0003](0003-members-sign-proof-of-spend.md), [Identity](../identity.md),
  [Proof of Spend](../proof-of-spend.md) section 6 ("Binding addresses to real people ... is the
  implementer's responsibility")

## Context

Proof of Spend shows that two members approved each expense, but not who those addresses are,
who funds a treasury, or whether the organisation behind it exists. Funders and foundations
asked for two checks: a foundation must know its donors (anti-money-laundering rules such as
SARLAFT in Colombia), and a donor must know the foundation is a real, registered entity before
giving.

Options considered:

1. **Truway checks identities and records them.** Simple, but it brings back the
   server-attested model ADR 0003 left behind, and makes Truway a party to every donation.
2. **Personal data, or plain hashes of it, on chain.** Public forever, and a plain hash of a
   national id is easy to reverse.
3. **Accredited verifiers attest on chain; data stays with them.** KYC/KYB providers already
   speak SEP-12, and SEP-1 lets a wallet find their server. The ledger only needs to say who
   verified which address, at which level and until when.

## Decision

1. **A registry of attestations.** `identity-registry` keeps one attestation per subject and
   kind (`Kyc`, `Kyb`), issued by a verifier the council accredited. It stores addresses,
   hashes, levels and timestamps, never personal data.
2. **A council, two signatures.** Accrediting or removing a verifier, changing the council,
   revoking on a verifier's behalf and upgrading the code are proposals that a second admin
   approves, as in `budget-treasury`.
3. **SEP-12 off chain.** Verifiers run a SEP-10 + SEP-12 server. The reference server in
   `services/sep12-kyc-server` runs automatic checks (NIT check digit, age, formats, a
   watchlist), but only a compliance officer accepts a file.
4. **Opt-in for treasuries.** A treasury's admins may set a compliance policy (registry and
   minimum level) by proposal. With a policy, `fund` refuses unverified donors with
   `DonorNotVerified` (17). Without one, it behaves exactly as before.
5. **Foundations are verified through their treasury.** KYB attests the treasury contract
   itself, only after the chain confirms that the representative is one of its admins. Its
   `subject_ref` is a public hash of the registration number, so donors can check it.
6. **`proof-of-spend/1` does not change.** Identity has its own event schema
   (`identity-registry/1`); `budget-treasury` adds `compliance_set`, `SetCompliance`,
   `ClearCompliance`, two error codes and a storage key, all additive.

## Consequences

- A foundation can prove that every donation came from a verified address, and a donor can
  check a foundation before giving, without asking Truway.
- Trust moves to the council's choice of verifiers. A removed verifier's attestations stop
  counting at once, which also means its honest attestations must be renewed with another one.
- Every `fund` under a policy makes a cross-contract call, and donors must renew their
  verification at most every two years.
- Payees (`Pay.to`) are checked when the policy sets `payees`; expenses paid off the ledger name
  their payee only by hash, so they are not.
- `budget-treasury` grows to 0.5.0. Deployed 0.4.0 instances keep working; they gain the policy
  only through an `Upgrade` proposal.
