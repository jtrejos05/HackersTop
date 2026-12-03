import assert from "node:assert/strict";
import { test } from "node:test";

import { report, type Standing } from "../src/report.js";

const standings: Standing[] = [
  { kind: "Kyc", status: "Expired", level: 1, expiresAt: 1_780_000_000n, verifier: "GVER" },
  { kind: "Kyb", status: "Verified", level: 2, expiresAt: 1_830_000_000n, verifier: "GVER" },
];

test("the report says where an address stands and why", () => {
  assert.deepEqual(report("GDONOR", standings), [
    "GDONOR",
    "  KYC (person): expired at level 1 (basic) on 2026-05-28, by GVER",
    "  KYB (organisation): verified at level 2 (enhanced) until 2027-12-28, by GVER",
  ]);
  assert.deepEqual(report("GDONOR", [{ kind: "Kyc", status: "None" }]), [
    "GDONOR",
    "  KYC (person): not verified",
  ]);
  assert.match(
    report("G", [{ kind: "Kyc", status: "VerifierRemoved", level: 1 }])[1]!,
    /verifier no longer accredited/,
  );
});

test("the report applies the treasury's policy", () => {
  const open = report("GDONOR", standings, { id: "CTREASURY", policy: undefined });
  assert.deepEqual(open.slice(3), [
    "Treasury CTREASURY",
    "  No compliance policy: anyone may fund, and payees are not checked.",
  ]);

  const strict = report("GDONOR", standings, {
    id: "CTREASURY",
    policy: { registry: "CREG", minLevel: 2, payees: true },
  });
  assert.deepEqual(strict.slice(4), [
    "  Requires verified donors at level 2 (enhanced) and verified payees.",
    "  May fund: yes",
    "  May be paid: yes",
  ]);

  const refused = report("GDONOR", [{ kind: "Kyc", status: "Revoked", level: 2 }], {
    id: "CTREASURY",
    policy: { registry: "CREG", minLevel: 1, payees: true },
  });
  assert.deepEqual(refused.slice(-2), ["  May fund: no (DonorNotVerified)", "  May be paid: no (PayeeNotVerified)"]);
});
