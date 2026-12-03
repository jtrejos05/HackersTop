import assert from "node:assert/strict";
import { test } from "node:test";

import { mayBePaid, mayFund, qualifies, type Policy, type Standing } from "../src/report.js";

const none: Standing[] = [
  { kind: "Kyc", status: "None" },
  { kind: "Kyb", status: "None" },
];
const basicPerson: Standing[] = [
  { kind: "Kyc", status: "Verified", level: 1 },
  { kind: "Kyb", status: "None" },
];
const enhancedCompany: Standing[] = [
  { kind: "Kyc", status: "None" },
  { kind: "Kyb", status: "Verified", level: 2 },
];
const donorsOnly: Policy = { registry: "CREG", minLevel: 1, payees: false };
const strict: Policy = { registry: "CREG", minLevel: 2, payees: true };

test("only a valid attestation at the level asked qualifies", () => {
  assert.equal(qualifies({ kind: "Kyc", status: "Verified", level: 1 }, 1), true);
  assert.equal(qualifies({ kind: "Kyc", status: "Verified", level: 1 }, 2), false);
  for (const status of ["None", "Expired", "Revoked", "VerifierRemoved"] as const) {
    assert.equal(qualifies({ kind: "Kyc", status, level: 2 }, 1), false, status);
  }
});

test("without a policy anyone may fund and be paid", () => {
  assert.equal(mayFund(none, undefined), true);
  assert.equal(mayBePaid(none, undefined), true);
});

test("a donor qualifies through KYC or KYB at the policy level", () => {
  assert.equal(mayFund(none, donorsOnly), false);
  assert.equal(mayFund(basicPerson, donorsOnly), true);
  assert.equal(mayFund(enhancedCompany, donorsOnly), true);
  assert.equal(mayFund(basicPerson, strict), false);
  assert.equal(mayFund(enhancedCompany, strict), true);
});

test("payees are checked only when the policy says so", () => {
  assert.equal(mayBePaid(none, donorsOnly), true);
  assert.equal(mayBePaid(none, strict), false);
  assert.equal(mayBePaid(basicPerson, strict), false);
  assert.equal(mayBePaid(enhancedCompany, strict), true);
});
