import assert from "node:assert/strict";
import { test } from "node:test";

import { toPolicy, toStanding } from "../src/report.js";

const VERIFIER = "GDVERIFIER";

test("registry results decode into a standing", () => {
  assert.deepEqual(toStanding("Kyc", { tag: "None", values: undefined }, undefined), {
    kind: "Kyc",
    status: "None",
  });
  assert.deepEqual(
    toStanding(
      "Kyb",
      { tag: "Verified", values: undefined },
      { level: 2, expires_at: 1_830_000_000n, verifier: VERIFIER, issued_at: 1n, revoked_at: 0n },
    ),
    { kind: "Kyb", status: "Verified", level: 2, expiresAt: 1_830_000_000n, verifier: VERIFIER },
  );
  assert.throws(() => toStanding("Kyc", { tag: "Unknown" }, undefined), /Unexpected status/);
});

test("a missing compliance policy means open funding", () => {
  assert.equal(toPolicy(undefined), undefined);
  assert.equal(toPolicy(null), undefined);
  assert.deepEqual(toPolicy({ registry: "CREG", min_level: 1, payees: true }), {
    registry: "CREG",
    minLevel: 1,
    payees: true,
  });
  // A treasury from before the payee rule has no `payees` field.
  assert.deepEqual(toPolicy({ registry: "CREG", min_level: 2 }), {
    registry: "CREG",
    minLevel: 2,
    payees: false,
  });
});
