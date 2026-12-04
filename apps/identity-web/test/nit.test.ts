import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { checkNit, formatNit, kybSubjectRef, nitCheckDigit } from "../src/lib/nit.ts";

test("check digits follow the DIAN weights", () => {
  assert.equal(nitCheckDigit("900123456"), 8);
  assert.equal(nitCheckDigit("800197268"), 4);
  assert.equal(nitCheckDigit("860007322"), 9);
});

test("a NIT is accepted with dots, spaces or no dash", () => {
  for (const input of ["900123456-8", "900.123.456-8", " 900 123 456-8 ", "9001234568"]) {
    assert.deepEqual(checkNit(input), { ok: true, base: "900123456", dv: 8 }, input);
  }
});

test("a wrong check digit says which one is expected", () => {
  assert.deepEqual(checkNit("900123456-7"), { ok: false, reason: "digit", expected: 8 });
  assert.deepEqual(checkNit("12-3"), { ok: false, reason: "format" });
  assert.deepEqual(checkNit("NIT 900123456"), { ok: false, reason: "format" });
});

test("formatNit groups thousands with dots", () => {
  assert.equal(formatNit("900123456", 8), "900.123.456-8");
});

test("the KYB subject ref is the one the SEP-12 server puts on chain", async () => {
  const expected = createHash("sha256").update("kyb:COL:900123456").digest("hex");
  assert.equal(await kybSubjectRef("900123456"), expected);
});
