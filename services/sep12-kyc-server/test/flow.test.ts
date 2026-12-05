import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import request from "supertest";

import { kybSubjectRef } from "../src/attestation.js";
import { loadConfig, parseOfficers } from "../src/config.js";
import { DryRunRegistry, type Claim } from "../src/registry.js";
import { createApp } from "../src/server.js";
import { Store } from "../src/store.js";
import { Vault } from "../src/vault.js";

const DATA_KEY = "11".repeat(32);
const OFFICER = "Bearer officer-token";
const SECOND_OFFICER = "Bearer second-officer-token";

function setup(treasuryAdmins: Record<string, string[]> = {}, registry = new DryRunRegistry(treasuryAdmins)) {
  const config = loadConfig({
    SIGNING_SECRET: Keypair.random().secret(),
    JWT_SECRET: "jwt-secret",
    OFFICERS: "Ana Officer:officer-token, Luis Officer:second-officer-token",
    SUBJECT_HMAC_KEY: "subject-key",
    DATA_KEY: DATA_KEY,
    HOME_DOMAIN: "kyc.test",
    DATA_DIR: mkdtempSync(join(tmpdir(), "sep12-")),
    WATCHLIST: "pablo escobar",
  });
  const app = createApp({ config, store: new Store(config.dataDir, new Vault(config.dataKey)), registry });
  return { app, registry, dataDir: config.dataDir };
}

type App = ReturnType<typeof setup>["app"];

/** Four eyes: the first officer approves, the second one's approval decides. */
async function approveTwice(app: App, id: string, status = 200) {
  const first = await request(app)
    .post(`/admin/customers/${id}/decision`)
    .set("Authorization", OFFICER)
    .send({ decision: "ACCEPTED" })
    .expect(200);
  assert.equal(first.body.status, "PROCESSING", "one approval is not enough");
  return request(app)
    .post(`/admin/customers/${id}/decision`)
    .set("Authorization", SECOND_OFFICER)
    .send({ decision: "ACCEPTED" })
    .expect(status);
}

/** SEP-10: fetch a challenge, sign it with the account's key, get a token. */
async function login(app: App, kp: Keypair): Promise<string> {
  const challenge = await request(app).get("/auth").query({ account: kp.publicKey() }).expect(200);
  const tx = TransactionBuilder.fromXDR(challenge.body.transaction, challenge.body.network_passphrase);
  tx.sign(kp);
  const res = await request(app).post("/auth").send({ transaction: tx.toXDR() }).expect(200);
  return res.body.token as string;
}

const donorFields = {
  first_name: "Ana",
  last_name: "Gómez",
  email_address: "ana@example.org",
  birth_date: "1990-05-01",
  address_country_code: "COL",
  id_type: "cedula_ciudadania",
  id_number: "1020304050",
  id_country_code: "COL",
};

const foundationFields = {
  type: "organization",
  "organization.name": "Fundación Ejemplo",
  "organization.registration_number": "800197268-4",
  "organization.address_country_code": "COL",
  "organization.registered_address": "Calle 1 # 2-3, Bogotá",
  "organization.email": "info@fundacion.example",
};

test("a donor goes from NEEDS_INFO to an attestation on chain", async () => {
  const { app, registry } = setup();
  const donor = Keypair.random();
  const token = await login(app, donor);
  const auth = { Authorization: `Bearer ${token}` };

  let res = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(res.body.status, "NEEDS_INFO");
  assert.ok(res.body.fields.id_number);

  // Part of the fields: still NEEDS_INFO, and values are never echoed.
  res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ first_name: "Ana", last_name: "Gómez" })
    .expect(202);
  const id = res.body.id as string;
  res = await request(app).get("/customer").set(auth).query({ id }).expect(200);
  assert.equal(res.body.status, "NEEDS_INFO");
  assert.equal(res.body.provided_fields.first_name.status, "PROCESSING");
  assert.ok(!JSON.stringify(res.body).includes("Gómez"));

  await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  res = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(res.body.status, "PROCESSING");
  assert.equal(registry.calls.length, 0, "nothing is attested before an officer decides");

  res = await approveTwice(app, id);
  assert.equal(res.body.status, "ACCEPTED");
  assert.deepEqual(registry.calls, [`attest ${donor.publicKey()} Kyc 1`]);
  const att = res.body.attestations[0];
  assert.equal(att.subject, donor.publicKey());
  assert.match(att.subjectRef, /^[0-9a-f]{64}$/);

  res = await request(app).get(`/identity/${donor.publicKey()}`).expect(200);
  assert.deepEqual(res.body, { address: donor.publicKey(), kyc: "Verified", kyb: "None" });

  // The evidence record hashes to what went on chain.
  res = await request(app).get(`/admin/customers/${id}/evidence`).set("Authorization", OFFICER).expect(200);
  assert.equal(res.body.record.fields.id_number, "1020304050");
  assert.equal(res.body.attestations[0].evidenceHash, att.evidenceHash);
});

test("a foundation is verified together with its treasury", async () => {
  const rep = Keypair.random();
  const treasury = StrKey.encodeContract(Buffer.alloc(32, 7));
  const { app, registry } = setup({ [treasury]: [rep.publicKey()] });
  const auth = { Authorization: `Bearer ${await login(app, rep)}` };

  const res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...foundationFields, stellar_treasury: treasury })
    .expect(202);
  await approveTwice(app, res.body.id);
  assert.deepEqual(registry.calls, [`attest ${rep.publicKey()} Kyb 1`, `attest ${treasury} Kyb 1`]);

  // A donor checks the foundation: the treasury is verified, and its
  // subject_ref is the hash of the NIT the donor can look up.
  const status = await request(app).get(`/identity/${treasury}`).expect(200);
  assert.equal(status.body.kyb, "Verified");
  assert.equal(registry.attested.get(`${treasury}/Kyb`)!.subjectRef, kybSubjectRef("COL", "800197268-4"));
});

test("a treasury is only attested for one of its admins", async () => {
  const rep = Keypair.random();
  const treasury = StrKey.encodeContract(Buffer.alloc(32, 8));
  const { app, registry } = setup({ [treasury]: [Keypair.random().publicKey()] });
  const auth = { Authorization: `Bearer ${await login(app, rep)}` };
  const res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...foundationFields, stellar_treasury: treasury })
    .expect(202);
  const decision = await approveTwice(app, res.body.id, 409);
  assert.match(decision.body.error, /not an admin/);
  assert.equal(registry.calls.length, 0);
});

test("an invalid NIT is rejected field by field", async () => {
  const { app } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...foundationFields, "organization.registration_number": "800197268-5" })
    .expect(202);
  const res = await request(app).get("/customer").set(auth).query({ type: "organization" }).expect(200);
  assert.equal(res.body.status, "NEEDS_INFO");
  const field = res.body.provided_fields["organization.registration_number"];
  assert.equal(field.status, "REJECTED");
  assert.match(field.error, /NIT/);
});

test("enhanced KYC needs the identity document files", async () => {
  const { app } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  let req = request(app).put("/customer").set(auth).field("type", "donor-enhanced");
  for (const [k, v] of Object.entries(donorFields)) req = req.field(k, v);
  await req.expect(202);
  let res = await request(app).get("/customer").set(auth).query({ type: "donor-enhanced" }).expect(200);
  assert.equal(res.body.status, "NEEDS_INFO");
  assert.deepEqual(Object.keys(res.body.fields).sort(), [
    "photo_id_back",
    "photo_id_front",
    "photo_proof_residence",
  ]);
  await request(app)
    .put("/customer")
    .set(auth)
    .field("type", "donor-enhanced")
    .attach("photo_id_front", Buffer.from("front"), "front.jpg")
    .attach("photo_id_back", Buffer.from("back"), "back.jpg")
    .expect(202);
  res = await request(app).get("/customer").set(auth).query({ type: "donor-enhanced" }).expect(200);
  assert.equal(res.body.status, "PROCESSING");
});

test("watchlist matches are flagged for the officer", async () => {
  const { app } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, first_name: "Pablo", last_name: "Escobar" })
    .expect(202);
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  assert.deepEqual(list.body[0].warnings, ["Watchlist match: pablo escobar"]);
});

test("the sanctions lists flag a listed person by name or by cédula, and the evidence names the lists", async () => {
  const { app } = setup();
  const put = async (fields: Record<string, string>) => {
    const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
    return (await request(app).put("/customer").set(auth).send({ ...donorFields, ...fields }).expect(202)).body.id;
  };
  // OFAC SDN 8158: MANCUSO GOMEZ, Salvatore, Cedula No. 6892624 (Colombia).
  const byName = await put({ first_name: "Salvatore", last_name: "Mancuso" });
  const byId = await put({ first_name: "Juan", last_name: "Nadie", id_number: "6892624" });
  const clean = await put({});
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  const warnings = (id: string) => list.body.find((c: { id: string }) => c.id === id).warnings as string[];
  assert.match(warnings(byName).join(), /OFAC SDN 8158 .*MANCUSO GOMEZ, Salvatore.* by name/);
  assert.match(warnings(byId).join(), /OFAC SDN 8158 .* by cédula/);
  assert.deepEqual(warnings(clean), []);

  await approveTwice(app, byName);
  const evidence = await request(app)
    .get(`/admin/customers/${byName}/evidence`)
    .set("Authorization", OFFICER)
    .expect(200);
  assert.deepEqual(
    evidence.body.record.screened_against.map((s: { list: string }) => s.list),
    ["OFAC SDN", "UN"],
  );
  assert.match(evidence.body.record.screened_against[0].published, /^\d{4}-\d{2}-\d{2}$/);
});

test("customers only see and change their own file", async () => {
  const { app } = setup();
  const alice = Keypair.random();
  const bob = Keypair.random();
  const a = { Authorization: `Bearer ${await login(app, alice)}` };
  const b = { Authorization: `Bearer ${await login(app, bob)}` };
  const res = await request(app).put("/customer").set(a).send(donorFields).expect(202);
  await request(app).get("/customer").set(b).query({ id: res.body.id }).expect(404);
  await request(app).put("/customer").set(b).send({ id: res.body.id, first_name: "Eve" }).expect(404);
  await request(app)
    .put("/customer")
    .set(b)
    .send({ account: alice.publicKey(), first_name: "Eve" })
    .expect(403);
  await request(app).get("/customer").expect(403);
  await request(app).get("/admin/customers").expect(401);
});

test("a challenge signed by another key is refused", async () => {
  const { app } = setup();
  const kp = Keypair.random();
  const challenge = await request(app).get("/auth").query({ account: kp.publicKey() }).expect(200);
  const tx = TransactionBuilder.fromXDR(challenge.body.transaction, challenge.body.network_passphrase);
  tx.sign(Keypair.random());
  await request(app).post("/auth").send({ transaction: tx.toXDR() }).expect(400);
});

test("deleting a customer erases its data and revokes its attestation", async () => {
  const { app, registry } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const res = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  await approveTwice(app, res.body.id);

  await request(app).delete(`/customer/${Keypair.random().publicKey()}`).set(auth).expect(404);
  await request(app).delete(`/customer/${donor.publicKey()}`).set(auth).expect(200);
  assert.equal(registry.calls.at(-1), `revoke ${donor.publicKey()} Kyc erased`);
  const after = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(after.body.status, "NEEDS_INFO");
  assert.equal(after.body.id, undefined);
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  assert.equal(list.body.length, 0);
});

test("changing an accepted file revokes its attestation until a new review", async () => {
  const { app, registry } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const res = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  const id = res.body.id as string;
  await approveTwice(app, id);

  // Sending the same data again changes nothing.
  await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  let view = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(view.body.status, "ACCEPTED");
  assert.deepEqual(registry.calls, [`attest ${donor.publicKey()} Kyc 1`]);

  // New data: the attestation is revoked and the file goes back to review.
  await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, id_number: "1020304051" })
    .expect(202);
  view = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(view.body.status, "PROCESSING");
  assert.equal(registry.calls.at(-1), `revoke ${donor.publicKey()} Kyc updated`);
  let onChain = await request(app).get(`/identity/${donor.publicKey()}`).expect(200);
  assert.equal(onChain.body.kyc, "Revoked");

  // Rejected after the change: it stays revoked, never verified.
  await request(app)
    .post(`/admin/customers/${id}/decision`)
    .set("Authorization", OFFICER)
    .send({ decision: "REJECTED" })
    .expect(200);
  onChain = await request(app).get(`/identity/${donor.publicKey()}`).expect(200);
  assert.equal(onChain.body.kyc, "Revoked");
  assert.equal(registry.calls.filter((c) => c.startsWith("revoke")).length, 1);
});

test("an officer can reject, and only files under review are decided", async () => {
  const { app, registry } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const res = await request(app).put("/customer").set(auth).send({ first_name: "Ana" }).expect(202);
  await request(app)
    .post(`/admin/customers/${res.body.id}/decision`)
    .set("Authorization", OFFICER)
    .send({ decision: "ACCEPTED" })
    .expect(409);
  await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  await request(app)
    .post(`/admin/customers/${res.body.id}/decision`)
    .set("Authorization", OFFICER)
    .send({ decision: "REJECTED", message: "Document does not match" })
    .expect(200);
  const view = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(view.body.status, "REJECTED");
  assert.equal(view.body.message, "Document does not match");
  assert.equal(registry.calls.length, 0);
});

test("stellar.toml announces the SEP-10 and SEP-12 endpoints", async () => {
  const { app } = setup();
  const res = await request(app).get("/.well-known/stellar.toml").expect(200);
  assert.match(res.text, /KYC_SERVER = "http:\/\/kyc\.test"/);
  assert.match(res.text, /WEB_AUTH_ENDPOINT = "http:\/\/kyc\.test\/auth"/);
  assert.match(res.text, /SIGNING_KEY = "G[A-Z2-7]{55}"/);
});

test("the evidence names the officer who owns the token, whatever the request says", async () => {
  const { app } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const res = await request(app).put("/customer").set(auth).send(donorFields).expect(202);

  await request(app).get("/admin/customers").set("Authorization", "Bearer not-a-token").expect(401);
  await request(app).get("/admin/customers").set("X-Officer", "Ana Officer").expect(401);
  await request(app)
    .post(`/admin/customers/${res.body.id}/decision`)
    .set("Authorization", SECOND_OFFICER)
    .set("X-Officer", "Ana Officer")
    .send({ decision: "ACCEPTED" })
    .expect(200);
  await request(app)
    .post(`/admin/customers/${res.body.id}/decision`)
    .set("Authorization", OFFICER)
    .set("X-Officer", "Luis Officer")
    .send({ decision: "ACCEPTED" })
    .expect(200);
  const evidence = await request(app)
    .get(`/admin/customers/${res.body.id}/evidence`)
    .set("Authorization", OFFICER)
    .expect(200);
  assert.deepEqual(evidence.body.record.officers, ["Luis Officer", "Ana Officer"]);
});

test("nothing is attested until a second, different officer approves", async () => {
  const { app, registry } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const { body } = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  const decide = (officer: string, status: number) =>
    request(app)
      .post(`/admin/customers/${body.id}/decision`)
      .set("Authorization", officer)
      .send({ decision: "ACCEPTED" })
      .expect(status);

  const me = await request(app).get("/admin/me").set("Authorization", OFFICER).expect(200);
  assert.equal(me.body.name, "Ana Officer");
  assert.equal(me.body.approvals_required, 2);
  assert.deepEqual(
    me.body.sanctions_lists.map((s: { list: string }) => s.list),
    ["OFAC SDN", "UN"],
  );

  let res = await decide(OFFICER, 200);
  assert.equal(res.body.status, "PROCESSING");
  assert.deepEqual(
    res.body.approvals.map((a: { officer: string }) => a.officer),
    ["Ana Officer"],
  );
  assert.equal(registry.calls.length, 0);

  // The same officer cannot approve twice.
  res = await decide(OFFICER, 409);
  assert.match(res.body.error, /different officer/);
  const view = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(view.body.status, "PROCESSING");

  res = await decide(SECOND_OFFICER, 200);
  assert.equal(res.body.status, "ACCEPTED");
  assert.deepEqual(registry.calls, [`attest ${donor.publicKey()} Kyc 1`]);
});

test("new data drops the approvals given to the old data", async () => {
  const { app, registry } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const { body } = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  const decide = (officer: string) =>
    request(app)
      .post(`/admin/customers/${body.id}/decision`)
      .set("Authorization", officer)
      .send({ decision: "ACCEPTED" })
      .expect(200);

  await decide(OFFICER);
  // The same data again keeps the approval; a change drops it.
  await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  let list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  assert.equal(list.body[0].approvals.length, 1);
  await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, id_number: "1020304051" })
    .expect(202);
  list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  assert.equal(list.body[0].approvals.length, 0);

  const res = await decide(SECOND_OFFICER);
  assert.equal(res.body.status, "PROCESSING", "one approval of the new data is not enough");
  assert.equal(registry.calls.length, 0);
});

test("customer records and uploads are encrypted at rest", async () => {
  const { app, dataDir } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  let req = request(app).put("/customer").set(auth).field("type", "donor-enhanced");
  for (const [k, v] of Object.entries(donorFields)) req = req.field(k, v);
  const { body } = await req
    .attach("photo_id_front", Buffer.from("PHOTO-OF-THE-CEDULA"), "front.jpg")
    .expect(202);

  // Nothing on disk reads as personal data.
  const sealed = readFileSync(join(dataDir, "customers.sealed"));
  for (const secret of ["Gómez", "1020304050", "ana@example.org"]) {
    assert.ok(!sealed.includes(secret), `${secret} must not be stored in clear`);
  }
  const [upload] = readdirSync(join(dataDir, "files"));
  assert.ok(!readFileSync(join(dataDir, "files", upload!)).includes("PHOTO-OF-THE-CEDULA"));

  // The officer still sees the document, decrypted.
  const file = await request(app)
    .get(`/admin/customers/${body.id}/files/photo_id_front`)
    .set("Authorization", OFFICER)
    .expect(200);
  assert.equal(Buffer.from(file.body).toString(), "PHOTO-OF-THE-CEDULA");

  // The same key reads the data back; another key cannot.
  assert.equal(new Store(dataDir, new Vault(Buffer.from(DATA_KEY, "hex"))).get(body.id)?.fields.id_number, "1020304050");
  assert.throws(() => new Store(dataDir, new Vault(Buffer.alloc(32, 2))), /wrong DATA_KEY or tampered/);

  // A tampered record is refused rather than read.
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1]! ^= 1;
  writeFileSync(join(dataDir, "customers.sealed"), tampered);
  assert.throws(() => new Store(dataDir, new Vault(Buffer.from(DATA_KEY, "hex"))), /tampered/);
});

test("a data folder with unencrypted records is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "sep12-plain-"));
  writeFileSync(join(dir, "customers.json"), "[]");
  assert.throws(() => new Store(dir, new Vault(Buffer.from(DATA_KEY, "hex"))), /unencrypted/);
  assert.throws(() => loadConfig({ ...baseEnv(), APPROVALS: "1", DATA_KEY: "short" }), /64 hex/);
});

function baseEnv() {
  return {
    SIGNING_SECRET: Keypair.random().secret(),
    JWT_SECRET: "jwt-secret",
    OFFICERS: "Ana:token-aaa",
    SUBJECT_HMAC_KEY: "subject-key",
    DATA_KEY,
  };
}

test("APPROVALS cannot ask for more officers than there are", () => {
  const env = baseEnv();
  assert.throws(() => loadConfig(env), /needs at least 2 officers/);
  assert.equal(loadConfig({ ...env, APPROVALS: "1" }).approvals, 1);
  assert.throws(() => loadConfig({ ...env, APPROVALS: "0" }), /1 or more/);
});

test("officers need distinct names and tokens of 8 or more characters", () => {
  assert.deepEqual(
    parseOfficers("Ana:token-aaa, Luis:token-bbb").map((o) => o.name),
    ["Ana", "Luis"],
  );
  assert.throws(() => parseOfficers("Ana:short"), /8 or more/);
  assert.throws(() => parseOfficers("token-without-name"), /needs a name/);
  assert.throws(() => parseOfficers("Ana:token-aaa,Ana:token-bbb"), /different name/);
  assert.throws(() => parseOfficers("Ana:token-aaa,Luis:token-aaa"), /different token/);
});

test("if the treasury cannot be attested, the representative's attestation is withdrawn", async () => {
  const rep = Keypair.random();
  const treasury = StrKey.encodeContract(Buffer.alloc(32, 9));
  // The ledger accepts the first attestation and fails on the second.
  class Flaky extends DryRunRegistry {
    override async attest(subject: string, claim: Claim): Promise<undefined> {
      if (subject === treasury) throw new Error("RPC unavailable");
      return super.attest(subject, claim);
    }
  }
  const registry = new Flaky({ [treasury]: [rep.publicKey()] });
  const { app } = setup({}, registry);
  const auth = { Authorization: `Bearer ${await login(app, rep)}` };
  const res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...foundationFields, stellar_treasury: treasury })
    .expect(202);

  await approveTwice(app, res.body.id, 500);

  assert.equal(await registry.status(rep.publicKey(), "Kyb"), "Revoked");
  assert.deepEqual(registry.calls, [`attest ${rep.publicKey()} Kyb 1`, `revoke ${rep.publicKey()} Kyb aborted`]);
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  const c = list.body.find((x: { id: string }) => x.id === res.body.id);
  assert.equal(c.status, "PROCESSING", "the file stays in review, to be accepted again");
  assert.equal(c.attestations.length, 1);
  assert.equal(c.attestations[0].revoked.reason, "aborted");
  assert.deepEqual(
    c.approvals.map((a: { officer: string }) => a.officer),
    ["Ana Officer"],
    "the failed approval is not kept",
  );
});
