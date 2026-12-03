# Examples

Read-only examples that show how anyone can check the record without an account. Planned, using
the client in [`../bindings`](../bindings):

- read a budget line and what was spent against it, per funding source;
- list the `expense_recorded` and `payment_executed` events of a project;
- check a supporting document against its `receipt_hash`.

Available:

- [`identity-check`](identity-check/README.md): whether a donor (`Kyc`), a foundation (`Kyb`) or
  a supplier is verified in [`identity-registry`](../contracts/identity-registry/README.md), and
  whether a treasury's compliance policy lets it fund or be paid.

Until then, [`docs/verification-spec.md`](../docs/verification-spec.md) shows each step with the
Stellar CLI and RPC.
