/**
 * End to end on testnet, through this server and the deployed contracts:
 *
 *   1. A new donor (friendbot account) tries to fund a treasury that only
 *      takes verified donors, and is refused (DonorNotVerified, #17).
 *   2. It signs in with SEP-10 and sends its KYC file with SEP-12.
 *   3. A compliance officer accepts the file: the server attests the donor
 *      in identity-registry, and the ledger now says Verified.
 *   4. The donor funds the treasury.
 *   5. The officer revokes the verification: the ledger says Revoked and the
 *      treasury refuses the donor again.
 *
 * Usage (from services/sep12-kyc-server):
 *
 *   IDENTITY_REGISTRY_ID=C... VERIFIER_SECRET=S... TREASURY_ID=C... npm run e2e:testnet
 *
 * VERIFIER_SECRET is the key of a verifier accredited in that registry, e.g.
 * `stellar keys secret ll-verifier` after scripts/demo-identity.sh. Never
 * commit it. Defaults point to the instances in deployments/testnet.json.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import request from "supertest";

import { loadConfig } from "../src/config.js";
import { CONSENT_VERSION } from "../src/fields.js";
import { SorobanRegistry } from "../src/registry.js";
import { createApp } from "../src/server.js";
import { Store } from "../src/store.js";
import { Vault } from "../src/vault.js";

const manifest = (await import("../../../deployments/testnet.json", { with: { type: "json" } }))
  .default as unknown as {
  contracts: Record<string, { contract_id: string }>;
};

const RPC_URL = process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org";
const REGISTRY = process.env.IDENTITY_REGISTRY_ID ?? manifest.contracts["identity-registry"]!.contract_id;
const TREASURY = process.env.TREASURY_ID ?? manifest.contracts["budget-treasury-kyc-demo"]!.contract_id;
const VERIFIER_SECRET = process.env.VERIFIER_SECRET;
const EXPLORER = "https://stellar.expert/explorer/testnet/tx";
const OFFICER = "Bearer e2e-officer";
const SECOND_OFFICER = "Bearer e2e-second-officer";

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const PROJECT = sha256("demo-project-comedor");
const SOURCE = sha256("demo-source-donaciones");

function step(s: string) {
  console.log(`\n== ${s}`);
}

async function friendbot(account: string) {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${account}`);
  if (!res.ok) throw new Error(`friendbot: ${res.status} ${await res.text()}`);
}

/** Sends `fund` signed by the donor; resolves to the tx hash, or rejects with the simulation error. */
async function fund(server: rpc.Server, donor: Keypair, stroops: bigint): Promise<string> {
  const account = await server.getAccount(donor.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(
      new Contract(TREASURY).call(
        "fund",
        nativeToScVal(donor.publicKey(), { type: "address" }),
        xdr.ScVal.scvBytes(PROJECT),
        xdr.ScVal.scvBytes(SOURCE),
        nativeToScVal(stroops, { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(donor);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error(`fund refused: ${sent.errorResult?.toXDR("base64")}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`fund failed (tx ${sent.hash})`);
  return sent.hash;
}

async function expectRefused(p: Promise<unknown>, code: number) {
  try {
    await p;
  } catch (e) {
    if (String(e).includes(`Error(Contract, #${code})`)) return;
    throw e;
  }
  throw new Error(`Expected Error(Contract, #${code})`);
}

async function main() {
  if (!VERIFIER_SECRET) {
    throw new Error("Set VERIFIER_SECRET to the key of an accredited verifier (stellar keys secret ll-verifier)");
  }
  const config = loadConfig({
    SIGNING_SECRET: Keypair.random().secret(),
    JWT_SECRET: randomBytes(32).toString("hex"),
    OFFICERS: `e2e first:${OFFICER.slice(7)},e2e second:${SECOND_OFFICER.slice(7)}`,
    SUBJECT_HMAC_KEY: randomBytes(32).toString("hex"),
    DATA_KEY: randomBytes(32).toString("hex"),
    HOME_DOMAIN: "kyc.e2e.test",
    DATA_DIR: mkdtempSync(join(tmpdir(), "sep12-e2e-")),
    SOROBAN_RPC_URL: RPC_URL,
    IDENTITY_REGISTRY_ID: REGISTRY,
    VERIFIER_SECRET,
    // The e2e walks the officers' path; a low-risk donor would be accepted on submission.
    AUTO_APPROVE_LOW_RISK: "0",
  });
  const registry = new SorobanRegistry(config.soroban!, config.networkPassphrase);
  const app = createApp({ config, store: new Store(config.dataDir, new Vault(config.dataKey)), registry });
  const server = new rpc.Server(RPC_URL);
  console.log(`Registry ${REGISTRY}\nTreasury ${TREASURY}`);

  step("1. A new donor is refused by the treasury");
  const donor = Keypair.random();
  await friendbot(donor.publicKey());
  console.log(`  donor ${donor.publicKey()}`);
  await expectRefused(fund(server, donor, 10_000_000n), 17);
  console.log("  ok   refused with Error(Contract, #17) DonorNotVerified");

  step("2. SEP-10 sign-in and SEP-12 KYC file");
  const challenge = await request(app).get("/auth").query({ account: donor.publicKey() }).expect(200);
  const tx = TransactionBuilder.fromXDR(challenge.body.transaction, challenge.body.network_passphrase);
  tx.sign(donor);
  const token = (await request(app).post("/auth").send({ transaction: tx.toXDR() }).expect(200)).body.token;
  const auth = { Authorization: `Bearer ${token}` };
  const put = await request(app)
    .put("/customer")
    .set(auth)
    .send({
      first_name: "Ana",
      last_name: "Demo",
      email_address: "ana.demo@example.org",
      birth_date: "1990-05-01",
      address_country_code: "COL",
      id_type: "cedula_ciudadania",
      id_number: String(randomInt(1_000_000_000, 1_999_999_999)),
      id_country_code: "COL",
      funds_origin: "salary",
      pep: "no",
      data_consent: CONSENT_VERSION,
    })
    .expect(202);
  const id = put.body.id as string;
  const view = await request(app).get("/customer").set(auth).expect(200);
  console.log(`  ok   customer ${id}: ${view.body.status}`);

  step("3. Two officers approve (four eyes): attestation on chain");
  const approve = (officer: string) =>
    request(app)
      .post(`/admin/customers/${id}/decision`)
      .set("Authorization", officer)
      .send({ decision: "ACCEPTED" })
      .expect(200);
  const first = await approve(OFFICER);
  if (first.body.status !== "PROCESSING" || first.body.attestations.length !== 0) {
    throw new Error("One approval must not attest anything");
  }
  console.log("  ok   first approval: still PROCESSING, nothing on chain");
  const decided = await approve(SECOND_OFFICER);
  console.log(`  ok   attested: ${EXPLORER}/${decided.body.attestations[0].txHash}`);
  const status = await registry.status(donor.publicKey(), "Kyc");
  if (status !== "Verified") throw new Error(`Expected Verified on chain, got ${status}`);
  console.log(`  ok   identity-registry says ${status}`);

  step("4. The verified donor funds the treasury");
  console.log(`  ok   funded 1 XLM: ${EXPLORER}/${await fund(server, donor, 10_000_000n)}`);

  step("5. The officer revokes: refused again");
  const revoked = await request(app)
    .post(`/admin/customers/${id}/revoke`)
    .set("Authorization", OFFICER)
    .send({ reason: "fraud" })
    .expect(200);
  console.log(`  ok   revoked: ${EXPLORER}/${revoked.body.attestations[0].revoked.txHash}`);
  console.log(`  ok   identity-registry says ${await registry.status(donor.publicKey(), "Kyc")}`);
  await expectRefused(fund(server, donor, 10_000_000n), 17);
  console.log("  ok   refused with Error(Contract, #17) DonorNotVerified");
  console.log("\nEnd to end on testnet: OK");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
