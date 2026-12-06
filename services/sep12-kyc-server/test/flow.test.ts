import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Keypair, StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import request from "supertest";

import { kybSubjectRef } from "../src/attestation.js";
import { anchorAccessLog } from "../src/audit.js";
import { loadConfig, parseOfficers } from "../src/config.js";
import { DEMO_RECORDS_ID } from "../src/background.js";
import { CONSENT_VERSION } from "../src/fields.js";
import { DryRunRegistry, type Claim } from "../src/registry.js";
import type { SigningKeyOf } from "../src/sep10.js";
import { createApp } from "../src/server.js";
import { Store } from "../src/store.js";
import { Vault } from "../src/vault.js";

const DATA_KEY = "11".repeat(32);
const OFFICER = "Bearer officer-token";
const SECOND_OFFICER = "Bearer second-officer-token";

function setup(
  treasuryAdmins: Record<string, string[]> = {},
  registry = new DryRunRegistry(treasuryAdmins),
  dataDir = mkdtempSync(join(tmpdir(), "sep12-")),
  extra: { env?: Record<string, string>; clientDomainKey?: SigningKeyOf } = {},
) {
  const config = loadConfig({
    SIGNING_SECRET: Keypair.random().secret(),
    JWT_SECRET: "jwt-secret",
    OFFICERS: "Ana Officer:officer-token, Luis Officer:second-officer-token",
    SUBJECT_HMAC_KEY: "subject-key",
    DATA_KEY: DATA_KEY,
    HOME_DOMAIN: "kyc.test",
    DATA_DIR: dataDir,
    WATCHLIST: "pablo escobar",
    AUTO_APPROVE_LOW_RISK: "0",
    ...extra.env,
  });
  const store = new Store(config.dataDir, new Vault(config.dataKey));
  const app = createApp({ config, store, registry, clientDomainKey: extra.clientDomainKey });
  return { app, registry, store, dataDir: config.dataDir };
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

/** A file as the officers see it once they open it (and the access log records it). */
async function detail(app: App, id: string, officer = OFFICER) {
  return (await request(app).get(`/admin/customers/${id}`).set("Authorization", officer).expect(200)).body;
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
  funds_origin: "salary",
  pep: "no",
  data_consent: CONSENT_VERSION,
};

const foundationFields = {
  type: "organization",
  "organization.name": "Fundación Ejemplo",
  "organization.registration_number": "800197268-4",
  "organization.address_country_code": "COL",
  "organization.registered_address": "Calle 1 # 2-3, Bogotá",
  "organization.email": "info@fundacion.example",
  beneficial_owners: "Lucía Martínez, 52123456, 60; Andrés Rojas, 79123456, 40",
  funds_origin: "donations",
  pep: "no",
  data_consent: CONSENT_VERSION,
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
  res = await request(app).put("/customer").set(auth).send({ first_name: "Ana", last_name: "Gómez" }).expect(202);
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

test("a low-risk person is accepted without an officer; anything else waits for two", async () => {
  const treasury = StrKey.encodeContract(Buffer.alloc(32, 9));
  const rep = Keypair.random();
  const { app, registry, store } = setup({ [treasury]: [rep.publicKey()] }, undefined, undefined, {
    env: { AUTO_APPROVE_LOW_RISK: "1" },
  });

  // Low risk: accepted on submission, recorded as automatic.
  const donor = Keypair.random();
  let auth = { Authorization: `Bearer ${await login(app, donor)}` };
  let res = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  assert.equal((await request(app).get("/customer").set(auth).expect(200)).body.status, "ACCEPTED");
  assert.deepEqual(registry.calls, [`attest ${donor.publicKey()} Kyc 1`]);
  assert.deepEqual(store.get(res.body.id)!.evidence!.officers, ["automatic (low risk)"]);

  // Medium risk (funds of other origin): officers decide.
  const other = Keypair.random();
  auth = { Authorization: `Bearer ${await login(app, other)}` };
  res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, id_number: "1020304051", funds_origin: "other", funds_origin_detail: "Venta de un carro" })
    .expect(202);
  assert.equal((await request(app).get("/customer").set(auth).expect(200)).body.status, "PROCESSING");
  await approveTwice(app, res.body.id);

  // An organization, even at low risk, always goes to the officers.
  auth = { Authorization: `Bearer ${await login(app, rep)}` };
  res = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...foundationFields, stellar_treasury: treasury })
    .expect(202);
  assert.equal(
    (await request(app).get("/customer").set(auth).query({ id: res.body.id }).expect(200)).body.status,
    "PROCESSING",
  );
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
    "funds_origin_detail",
    "pep_role",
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
  assert.deepEqual((await detail(app, list.body[0].id)).warnings, ["Watchlist match: pablo escobar"]);
});

test("the sanctions lists flag a listed person by name or by cédula, and the evidence names the lists", async () => {
  const { app } = setup();
  const auths = new Map<string, Record<string, string>>();
  const put = async (fields: Record<string, string>) => {
    const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
    const id = (
      await request(app)
        .put("/customer")
        .set(auth)
        .send({ ...donorFields, ...fields })
        .expect(202)
    ).body.id;
    auths.set(id, auth);
    return id as string;
  };
  // OFAC SDN 8158: MANCUSO GOMEZ, Salvatore, Cedula No. 6892624 (Colombia).
  const byName = await put({ first_name: "Salvatore", last_name: "Mancuso" });
  const byId = await put({ first_name: "Juan", last_name: "Nadie", id_number: "6892624" });
  const clean = await put({});
  const warnings = async (id: string) => (await detail(app, id)).warnings as string[];
  assert.match((await warnings(byName)).join(), /OFAC SDN 8158 .*MANCUSO GOMEZ, Salvatore.* by name/);
  assert.match((await warnings(byId)).join(), /OFAC SDN 8158 .* by cédula/);
  assert.deepEqual(await warnings(clean), []);

  // A match is high risk: the basic file waits for enhanced verification, and
  // the customer is not told why (no tipping off).
  const view = await request(app).get("/customer").set(auths.get(byName)!).expect(200);
  assert.equal(view.body.status, "NEEDS_INFO");
  assert.match(view.body.message, /enhanced verification/);
  assert.doesNotMatch(JSON.stringify(view.body), /sanction|OFAC|watchlist/i);

  // With documents, the officers review it with the alert in front of them.
  const enhanced = (
    await request(app)
      .put("/customer")
      .set(auths.get(byName)!)
      .field("type", "donor-enhanced")
      .field("first_name", "Salvatore")
      .field("last_name", "Mancuso")
      .field("email_address", "x@example.org")
      .field("birth_date", "1964-08-17")
      .field("address_country_code", "COL")
      .field("id_type", "cedula_ciudadania")
      .field("id_number", "1020304050")
      .field("id_country_code", "COL")
      .field("funds_origin", "salary")
      .field("pep", "no")
      .field("data_consent", CONSENT_VERSION)
      .attach("photo_id_front", Buffer.from("front"), "front.jpg")
      .attach("photo_id_back", Buffer.from("back"), "back.jpg")
      .expect(202)
  ).body.id;
  assert.equal((await detail(app, enhanced)).status, "PROCESSING");
  await approveTwice(app, enhanced);
  const evidence = await request(app)
    .get(`/admin/customers/${enhanced}/evidence`)
    .set("Authorization", OFFICER)
    .expect(200);
  assert.deepEqual(
    evidence.body.record.screened_against.map((s: { list: string }) => s.list),
    ["OFAC SDN", "UN"],
  );
  assert.deepEqual(evidence.body.record.risk, { level: "high", reasons: ["sanctions_match"] });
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
  await request(app).put("/customer").set(b).send({ account: alice.publicKey(), first_name: "Eve" }).expect(403);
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
  assert.match(res.text, /\[DOCUMENTATION\]\nORG_NAME = "Constancia/);
  assert.match(res.text, /ORG_DESCRIPTION = "/);
  // Without an on-chain verifier there is no account to announce.
  assert.doesNotMatch(res.text, /ACCOUNTS/);
});

test("stellar.toml ties the domain to the verifier account when attestations go on chain", async () => {
  const verifier = Keypair.random();
  const registryId = StrKey.encodeContract(Buffer.alloc(32, 7));
  const { app } = setup({}, undefined, undefined, {
    env: { SOROBAN_RPC_URL: "http://rpc.test", IDENTITY_REGISTRY_ID: registryId, VERIFIER_SECRET: verifier.secret() },
  });
  const res = await request(app).get("/.well-known/stellar.toml").expect(200);
  assert.ok(res.text.includes(`\nACCOUNTS = ["${verifier.publicKey()}"]\n`));
  assert.match(res.text, new RegExp(`^IDENTITY_REGISTRY = "${registryId}"$`, "m"));
});

test("SEP-10 with client_domain needs the wallet's signature too, and the token names the domain", async () => {
  const wallet = Keypair.random();
  const { app } = setup({}, undefined, undefined, {
    clientDomainKey: async (d) => {
      if (d !== "wallet.example") throw new Error("no toml");
      return wallet.publicKey();
    },
  });
  const user = Keypair.random();
  const challenge = (domain: string) =>
    request(app).get("/auth").query({ account: user.publicKey(), client_domain: domain });

  await challenge("unknown.example").expect(400);
  await challenge("localhost").expect(400);
  await challenge("10.0.0.1").expect(400);
  // A domain that publishes this server's own key is refused, not a crash.
  let serverKey = "";
  const { app: other } = setup({}, undefined, undefined, { clientDomainKey: async () => serverKey });
  serverKey = (await request(other).get("/.well-known/stellar.toml")).text.match(
    /SIGNING_KEY = "(G[A-Z2-7]{55})"/,
  )![1]!;
  await request(other).get("/auth").query({ account: user.publicKey(), client_domain: "self.example" }).expect(400);

  const { body } = await challenge("wallet.example").expect(200);
  const onlyUser = TransactionBuilder.fromXDR(body.transaction, body.network_passphrase);
  onlyUser.sign(user);
  await request(app).post("/auth").send({ transaction: onlyUser.toXDR() }).expect(400);

  const both = TransactionBuilder.fromXDR(body.transaction, body.network_passphrase);
  both.sign(user, wallet);
  const { token } = (await request(app).post("/auth").send({ transaction: both.toXDR() }).expect(200)).body;
  const claims = JSON.parse(Buffer.from(String(token).split(".")[1]!, "base64url").toString());
  assert.equal(claims.client_domain, "wallet.example");
  assert.equal(claims.sub, user.publicKey());
});

test("the access log's latest hash is anchored on chain, and a rewritten log no longer matches", async () => {
  const registry = new DryRunRegistry();
  const { app, store } = setup({}, registry);
  const empty = await request(app).get("/access-log/anchor").expect(200);
  assert.equal(empty.body.on_chain, null);
  assert.equal(await anchorAccessLog(store.access, registry), undefined); // nothing to anchor yet

  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const { id } = (await request(app).put("/customer").set(auth).send(donorFields).expect(202)).body;
  await detail(app, id);
  const anchor = await anchorAccessLog(store.access, registry);
  assert.equal(anchor?.hash, store.access.head()?.hash);
  assert.deepEqual(registry.anchors, [anchor!.hash]);
  assert.equal(await anchorAccessLog(store.access, registry), undefined); // unchanged: no new anchor

  const res = await request(app).get("/access-log/anchor").expect(200);
  assert.equal(res.body.matches_chain, true);
  assert.equal(res.body.on_chain, anchor!.hash);
  assert.equal(res.headers["access-control-allow-origin"], "*");
  const access = await request(app).get(`/admin/customers/${id}/access`).set("Authorization", OFFICER).expect(200);
  assert.equal(access.body.anchor.hash, anchor!.hash);

  // Whoever rewrites the whole log cannot reproduce the hash already on chain.
  registry.anchors.push("ab".repeat(32));
  assert.equal((await request(app).get("/access-log/anchor").expect(200)).body.matches_chain, false);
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
  const { body } = await req.attach("photo_id_front", Buffer.from("PHOTO-OF-THE-CEDULA"), "front.jpg").expect(202);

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
  assert.equal(
    new Store(dataDir, new Vault(Buffer.from(DATA_KEY, "hex"))).get(body.id)?.fields.id_number,
    "1020304050",
  );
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
  const c = await detail(app, res.body.id);
  assert.equal(c.status, "PROCESSING", "the file stays in review, to be accepted again");
  assert.equal(c.attestations.length, 1);
  assert.equal(c.attestations[0].revoked.reason, "aborted");
  assert.deepEqual(
    c.approvals.map((a: { officer: string }) => a.officer),
    ["Ana Officer"],
    "the failed approval is not kept",
  );
});

test("the declarations are checked: origin of funds, PEP and the data authorization", async () => {
  const { app } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, funds_origin: "other", pep: "yes", data_consent: "old-version" })
    .expect(202);
  const res = await request(app).get("/customer").set(auth).expect(200);
  assert.equal(res.body.status, "NEEDS_INFO");
  assert.match(res.body.fields.funds_origin_detail.description, /required when funds_origin is other/);
  const errors = Object.fromEntries(
    Object.entries(res.body.provided_fields as Record<string, { error?: string }>).map(([k, f]) => [k, f.error]),
  );
  assert.match(errors.data_consent!, /ley1581/);
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  const c = await detail(app, list.body[0].id);
  assert.match(c.field_errors.funds_origin_detail, /Describe/);
  assert.match(c.field_errors.pep_role, /public office/);
  assert.equal(c.consent, undefined, "an outdated authorization is not recorded");
});

test("a PEP is high risk: enhanced verification first, and the evidence keeps the declarations and the consent", async () => {
  const { app } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const pep = { ...donorFields, pep: "yes", pep_role: "Concejal de Bogotá, 2020-2023" };
  const basic = (await request(app).put("/customer").set(auth).send(pep).expect(202)).body.id;
  assert.equal((await detail(app, basic)).risk.level, "high");
  assert.equal((await request(app).get("/customer").set(auth).expect(200)).body.status, "NEEDS_INFO");
  // Even if an officer tries, a high-risk file is not accepted at the basic level.
  await request(app)
    .post(`/admin/customers/${basic}/decision`)
    .set("Authorization", OFFICER)
    .send({ decision: "ACCEPTED" })
    .expect(409);

  let req = request(app).put("/customer").set(auth).field("type", "donor-enhanced");
  for (const [k, v] of Object.entries(pep)) req = req.field(k, v);
  const enhanced = (
    await req
      .attach("photo_id_front", Buffer.from("f"), "f.jpg")
      .attach("photo_id_back", Buffer.from("b"), "b.jpg")
      .expect(202)
  ).body.id;
  await approveTwice(app, enhanced);
  const { record } = (
    await request(app).get(`/admin/customers/${enhanced}/evidence`).set("Authorization", OFFICER).expect(200)
  ).body;
  assert.deepEqual(record.risk, { level: "high", reasons: ["pep"] });
  assert.equal(record.fields.pep_role, "Concejal de Bogotá, 2020-2023");
  assert.equal(record.fields.funds_origin, "salary");
  assert.equal(record.consent.version, CONSENT_VERSION);
  assert.ok(Date.parse(record.consent.at) <= Date.now());
});

test("beneficial owners are required for a foundation, parsed, and screened by cédula", async () => {
  const { app } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const put = (beneficial_owners: string) =>
    request(app)
      .put("/customer")
      .set(auth)
      .send({ ...foundationFields, beneficial_owners })
      .expect(202);
  const errorOf = async () => {
    const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
    return (await detail(app, list.body[0].id)).field_errors.beneficial_owners as string | undefined;
  };
  await put("Lucía Martínez 60");
  assert.match((await errorOf())!, /name, id number, percentage/);
  await put("Lucía Martínez, 52123456, 70; Andrés Rojas, 79123456, 40");
  assert.match((await errorOf())!, /more than 100/);
  // OFAC SDN 8158 by cédula, hidden among the owners.
  await put("Lucía Martínez, 52123456, 60; Otro Socio, 6.892.624, 40");
  assert.equal(await errorOf(), undefined);
  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  const c = await detail(app, list.body[0].id);
  assert.match(c.warnings.join(), /OFAC SDN 8158 .* by cédula/);
  assert.equal(c.risk.level, "high");
});

test("the queue shows no personal data, and every opening and decision lands in a hash-chained access log", async () => {
  const { app, dataDir } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const { body } = await request(app).put("/customer").set(auth).send(donorFields).expect(202);

  const list = await request(app).get("/admin/customers").set("Authorization", OFFICER).expect(200);
  assert.deepEqual(Object.keys(list.body[0]).sort(), [
    "alerts",
    "approvals",
    "created_at",
    "id",
    "name",
    "risk",
    "status",
    "type",
    "updated_at",
  ]);
  assert.ok(!JSON.stringify(list.body).includes("1020304050"));
  assert.equal(list.body[0].name, "A. G.");
  assert.ok(!/Ana|Gómez/.test(JSON.stringify(list.body)), "only initials in the queue");

  await detail(app, body.id);
  await detail(app, body.id, SECOND_OFFICER);
  await approveTwice(app, body.id);
  await request(app).get(`/admin/customers/${body.id}/evidence`).set("Authorization", OFFICER).expect(200);

  let access = await request(app).get(`/admin/customers/${body.id}/access`).set("Authorization", OFFICER).expect(200);
  assert.deepEqual(
    access.body.entries.map((e: { by: string; action: string; detail?: string }) => [e.by, e.action, e.detail]),
    [
      ["Ana Officer", "view", undefined],
      ["Luis Officer", "view", undefined],
      ["Ana Officer", "approve", "PROCESSING"],
      ["Luis Officer", "approve", "ACCEPTED"],
      ["Ana Officer", "view_evidence", undefined],
    ],
  );
  assert.equal(access.body.chain_intact, true);
  assert.ok(!readFileSync(join(dataDir, "access.log"), "utf8").includes("Gómez"));

  // Editing one entry breaks the chain, and the server says so.
  const log = readFileSync(join(dataDir, "access.log"), "utf8").replace('"by":"Luis Officer"', '"by":"Nadie"');
  writeFileSync(join(dataDir, "access.log"), log);
  const { app: reopened } = setup({}, undefined, dataDir);
  access = await request(reopened).get(`/admin/customers/${body.id}/access`).set("Authorization", OFFICER).expect(200);
  assert.equal(access.body.chain_intact, false);
});

test("the donation certificate data goes only to the verified account itself", async () => {
  const { app } = setup();
  const donor = Keypair.random();
  const auth = { Authorization: `Bearer ${await login(app, donor)}` };
  const { body } = await request(app).put("/customer").set(auth).send(donorFields).expect(202);
  await request(app).get("/customer/certificate").set(auth).expect(404);
  await approveTwice(app, body.id);
  const cert = await request(app).get("/customer/certificate").set(auth).expect(200);
  assert.equal(cert.body.name, `${donorFields.first_name} ${donorFields.last_name}`);
  assert.deepEqual(cert.body.document, { type: "cedula_ciudadania", number: donorFields.id_number });
  assert.match(cert.body.evidence_hash, /^[0-9a-f]{64}$/);
  const other = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  await request(app).get("/customer/certificate").set(other).expect(404);
  await request(app).get("/customer/certificate").expect(403);
});

test("an officer runs a background check: it needs the authorization, is logged, and goes into the evidence", async () => {
  const { app, store } = setup();
  const auth = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const { body } = await request(app)
    .put("/customer")
    .set(auth)
    .send({ ...donorFields, id_number: DEMO_RECORDS_ID })
    .expect(202);
  await request(app).post(`/admin/customers/${body.id}/background-check`).expect(401);
  const check = await request(app)
    .post(`/admin/customers/${body.id}/background-check`)
    .set("Authorization", OFFICER)
    .expect(200);
  assert.equal(check.body.provider, "demo");
  assert.equal(check.body.simulated, true);
  assert.equal(check.body.by, "Ana Officer");
  assert.deepEqual(
    check.body.results.map((r: { source: string; status: string }) => [r.source, r.status]),
    [
      ["policia", "records"],
      ["procuraduria", "records"],
    ],
  );
  assert.equal((await detail(app, body.id)).background.results.length, 2);
  const me = await request(app).get("/admin/me").set("Authorization", OFFICER).expect(200);
  assert.deepEqual(me.body.background_checks, { provider: "demo", simulated: true });

  await approveTwice(app, body.id);
  const { record } = (
    await request(app).get(`/admin/customers/${body.id}/evidence`).set("Authorization", OFFICER).expect(200)
  ).body;
  assert.equal(record.background.document.number, DEMO_RECORDS_ID);
  const access = await request(app).get(`/admin/customers/${body.id}/access`).set("Authorization", OFFICER).expect(200);
  assert.ok(
    access.body.entries.some(
      (e: { action: string; by: string }) => e.action === "background_check" && e.by === "Ana Officer",
    ),
  );

  // Without an authorization on file, no check.
  const other = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const { data_consent: _, ...noConsent } = donorFields;
  const second = (await request(app).put("/customer").set(other).send(noConsent).expect(202)).body.id;
  await request(app).post(`/admin/customers/${second}/background-check`).set("Authorization", OFFICER).expect(409);

  // An authorization from before background checks were covered is not enough either.
  const third = { Authorization: `Bearer ${await login(app, Keypair.random())}` };
  const old = (await request(app).put("/customer").set(third).send(donorFields).expect(202)).body.id;
  const c = store.get(old)!;
  c.consent = { version: "ley1581-2026-12", at: c.consent!.at };
  store.save(c);
  const refused = await request(app)
    .post(`/admin/customers/${old}/background-check`)
    .set("Authorization", OFFICER)
    .expect(409);
  assert.match(refused.body.error, /background checks/);
});
