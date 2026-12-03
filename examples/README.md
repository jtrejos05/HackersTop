# Examples

Read-only examples that show how anyone can check the record without an account. Planned, using
the client in [`../bindings`](../bindings):

- read a budget line and what was spent against it, per funding source;
- list the `expense_recorded` and `payment_executed` events of a project;
- check a supporting document against its `receipt_hash`;
- check whether a donor (`Kyc`) or a foundation (`Kyb`) is verified before giving or accepting
  funds, with `is_verified` and `status` of
  [`identity-registry`](../contracts/identity-registry/README.md).

Until then, [`docs/verification-spec.md`](../docs/verification-spec.md) shows each step with the
Stellar CLI and RPC.
