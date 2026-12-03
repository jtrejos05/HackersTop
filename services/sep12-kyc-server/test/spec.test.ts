/**
 * The server encodes arguments by hand; this checks them against the spec
 * of the identity-registry WASM, as embedded in its generated bindings, so a
 * change to the contract's types cannot silently break attestations.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { Keypair } from "@stellar/stellar-sdk";
import { Spec } from "@stellar/stellar-sdk/contract";

import { claimToScVal, kindToScVal } from "../src/registry.js";

function registrySpec(): Spec {
  const src = readFileSync(
    new URL("../../../bindings/typescript/identity-registry/src/index.ts", import.meta.url),
    "utf8",
  );
  const body = src.slice(src.indexOf("new ContractSpec(["));
  const entries = [...body.slice(0, body.indexOf("])")).matchAll(/"([A-Za-z0-9+/=]+)"/g)].map((m) => m[1]!);
  assert.ok(entries.length > 10, "spec entries found in the bindings");
  return new Spec(entries);
}

test("attest and revoke arguments match the contract spec", () => {
  const spec = registrySpec();
  const verifier = Keypair.random().publicKey();
  const subject = Keypair.random().publicKey();
  const claim = {
    kind: "Kyb" as const,
    level: 2,
    subjectRef: "11".repeat(32),
    evidenceHash: "22".repeat(32),
    expiresAt: 1_800_000_000,
  };
  const [, , expected] = spec.funcArgsToScVals("attest", {
    verifier,
    subject,
    claim: {
      kind: { tag: "Kyb", values: undefined },
      level: 2,
      subject_ref: Buffer.from(claim.subjectRef, "hex"),
      evidence_hash: Buffer.from(claim.evidenceHash, "hex"),
      expires_at: 1_800_000_000n,
    },
  });
  assert.equal(claimToScVal(claim).toXDR("base64"), expected!.toXDR("base64"));

  const [, , kind] = spec.funcArgsToScVals("revoke", {
    verifier,
    subject,
    kind: { tag: "Kyc", values: undefined },
    reason: "erased",
  });
  assert.equal(kindToScVal("Kyc").toXDR("base64"), kind!.toXDR("base64"));
});
