import assert from "node:assert/strict";
import { createHmac, createHash } from "node:crypto";
import { test } from "node:test";

import { scValToNative } from "@stellar/stellar-sdk";

import { canonicalJson, kybSubjectRef, kycSubjectRef } from "../src/attestation.js";
import { claimToScVal } from "../src/registry.js";
import { ageOn, nitCheckDigit, parseNit, screen, validateFields } from "../src/validation.js";

test("NIT check digits match the DIAN's", () => {
  // Published NITs: DIAN, Bancolombia, Ecopetrol.
  assert.equal(nitCheckDigit("800197268"), 4);
  assert.equal(nitCheckDigit("890903938"), 8);
  assert.equal(nitCheckDigit("899999068"), 1);
  assert.deepEqual(parseNit("800.197.268-4"), { base: "800197268", dv: 4 });
  assert.deepEqual(parseNit("8001972684"), { base: "800197268", dv: 4 });
  assert.equal(parseNit("800197268-5"), undefined);
  assert.equal(parseNit("abc"), undefined);
});

test("ages are computed on the calendar", () => {
  const today = new Date(Date.UTC(2026, 11, 3));
  assert.equal(ageOn("2008-12-03", today), 18);
  assert.equal(ageOn("2008-12-04", today), 17);
  assert.equal(ageOn("2008-02-30", today), undefined);
  assert.equal(ageOn("03/12/2008", today), undefined);
});

test("fields are checked and the errors say why", () => {
  const today = new Date(Date.UTC(2026, 11, 3));
  assert.deepEqual(
    validateFields(
      {
        first_name: "Ana",
        email_address: "ana@example.org",
        birth_date: "1990-05-01",
        address_country_code: "COL",
        id_type: "cedula_ciudadania",
        id_number: "1.020.304.050",
      },
      today,
    ),
    {},
  );
  const errors = validateFields(
    {
      email_address: "not-an-email",
      birth_date: "2012-01-01",
      address_country_code: "CO",
      id_type: "cedula_ciudadania",
      id_number: "12",
      "organization.address_country_code": "COL",
      "organization.registration_number": "900123456-1",
      stellar_treasury: "GABC",
    },
    today,
  );
  assert.deepEqual(Object.keys(errors).sort(), [
    "address_country_code",
    "birth_date",
    "email_address",
    "id_number",
    "organization.registration_number",
    "stellar_treasury",
  ]);
  assert.match(errors.birth_date!, /18/);
});

test("screening flags watchlist names", () => {
  assert.deepEqual(
    screen({ first_name: "Juan", last_name: "Pérez" }, ["juan pérez"]),
    ["juan pérez"],
  );
  assert.deepEqual(screen({ "organization.shareholder_name": "A, B" }, ["b"]), ["b"]);
  assert.deepEqual(screen({ first_name: "Ana" }, ["juan pérez"]), []);
});

test("screening is not fooled by case, accents or extra spaces", () => {
  const watchlist = ["juan pérez"];
  for (const [first_name, last_name] of [
    ["JUAN", "PEREZ"],
    ["  Juan ", " Pérez"],
    ["Juan", "Pe\u0301rez" /* decomposed é */],
  ]) {
    assert.deepEqual(screen({ first_name: first_name!, last_name: last_name! }, watchlist), [
      "juan pérez",
    ]);
  }
  assert.deepEqual(screen({ "organization.director_name": "Juan   Perez" }, watchlist), ["juan pérez"]);
});

test("a foundation's subject_ref can be recomputed by anyone from its NIT", () => {
  const expected = createHash("sha256").update("kyb:COL:800197268").digest("hex");
  assert.equal(kybSubjectRef("COL", "800.197.268-4"), expected);
  assert.equal(kybSubjectRef("COL", "8001972684"), expected);
});

test("a person's subject_ref needs the verifier's key", () => {
  const ref = kycSubjectRef("secret", "COL", "cedula_ciudadania", "1.020.304.050");
  const plain = createHash("sha256").update("kyc:COL:cedula_ciudadania:1020304050").digest("hex");
  assert.notEqual(ref, plain);
  assert.equal(
    ref,
    createHmac("sha256", "secret").update("kyc:COL:cedula_ciudadania:1020304050").digest("hex"),
  );
});

test("canonical JSON sorts keys at every level", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: "x" } }), '{"a":{"c":"x","d":[2,{"e":0,"f":1}]},"b":1}');
});

test("a claim is encoded as the contract's Claim struct", () => {
  const v = claimToScVal({
    kind: "Kyb",
    level: 2,
    subjectRef: "11".repeat(32),
    evidenceHash: "22".repeat(32),
    expiresAt: 1_800_000_000,
  });
  const native = scValToNative(v) as Record<string, unknown>;
  // Struct fields go in lexicographic order, as the contract expects.
  assert.deepEqual(Object.keys(native), ["evidence_hash", "expires_at", "kind", "level", "subject_ref"]);
  assert.equal(native.expires_at, 1_800_000_000n, "u64");
  assert.deepEqual(native.kind, ["Kyb"]);
  assert.equal(native.level, 2);
  assert.equal(Buffer.from(native.subject_ref as Uint8Array).toString("hex"), "11".repeat(32));
  assert.throws(() =>
    claimToScVal({ kind: "Kyc", level: 1, subjectRef: "ab", evidenceHash: "22".repeat(32), expiresAt: 1 }),
  );
});

test("registration numbers outside Colombia use a plain format", () => {
  const peru = { "organization.address_country_code": "PER" };
  assert.deepEqual(validateFields({ ...peru, "organization.registration_number": "20100047218" }), {});
  assert.deepEqual(validateFields({ ...peru, "organization.registration_number": "B-123/45" }), {});
  assert.deepEqual(
    Object.keys(validateFields({ ...peru, "organization.registration_number": "x" })),
    ["organization.registration_number"],
  );
  // Without a country there is no NIT check digit to apply.
  assert.deepEqual(validateFields({ "organization.registration_number": "900123456-1" }), {});
});

test("an organisation website is a full http(s) URL", () => {
  assert.deepEqual(validateFields({ "organization.website": "https://example.org" }), {});
  assert.deepEqual(validateFields({ "organization.website": "http://example.org/about" }), {});
  for (const website of ["example.org", "ftp://example.org", "https://"]) {
    assert.deepEqual(Object.keys(validateFields({ "organization.website": website })), [
      "organization.website",
    ]);
  }
});

test("names are between 2 and 120 characters", () => {
  assert.deepEqual(validateFields({ first_name: "Al", "organization.name": "x".repeat(120) }), {});
  const errors = validateFields({
    first_name: " A ",
    last_name: "y".repeat(121),
    "organization.director_name": "Z",
  });
  assert.deepEqual(Object.keys(errors).sort(), [
    "first_name",
    "last_name",
    "organization.director_name",
  ]);
  // An empty field counts as missing, not as invalid.
  assert.deepEqual(validateFields({ first_name: "" }), {});
});

test("birth dates must be plausible", () => {
  const today = new Date(Date.UTC(2026, 11, 3));
  assert.deepEqual(validateFields({ birth_date: "2008-12-03" }, today), {});
  assert.match(validateFields({ birth_date: "1900-01-01" }, today).birth_date!, /valid date/);
  assert.match(validateFields({ birth_date: "1990-13-01" }, today).birth_date!, /valid date/);
  assert.match(validateFields({ birth_date: "2008-12-04" }, today).birth_date!, /18/);
});

test("identity document numbers follow their type", () => {
  const ok = (fields: Record<string, string>) => assert.deepEqual(validateFields(fields), {});
  const bad = (fields: Record<string, string>) =>
    assert.deepEqual(Object.keys(validateFields(fields)), ["id_number"]);
  ok({ id_type: "cedula_ciudadania", id_number: "52.123.456" });
  bad({ id_type: "cedula_ciudadania", id_number: "12345678901" });
  bad({ id_type: "cedula_ciudadania", id_number: "AB123456" });
  ok({ id_type: "passport", id_number: "AB123456" });
  ok({ id_type: "passport", id_number: "X-1234" });
  bad({ id_type: "passport", id_number: "AB1" });
  bad({ id_type: "passport", id_number: "AB#123456" });
});

test("a treasury is a Stellar contract id", () => {
  const contract = "C" + "A".repeat(55);
  assert.deepEqual(validateFields({ stellar_treasury: contract }), {});
  for (const treasury of ["G" + "A".repeat(55), "c" + "a".repeat(55), contract + "A", "C" + "1".repeat(55)]) {
    assert.deepEqual(Object.keys(validateFields({ stellar_treasury: treasury })), ["stellar_treasury"]);
  }
});

test("NIT bases have 6 to 15 digits, dots aside", () => {
  assert.throws(() => nitCheckDigit(""));
  assert.throws(() => nitCheckDigit("1".repeat(16)));
  // Dots are separators: "1.2.3.4" is a 4-digit base, too short for a NIT.
  assert.equal(parseNit("1.2.3.4-5"), undefined);
  assert.equal(parseNit(` 800197268-${nitCheckDigit("800197268")} `)?.base, "800197268");
});
