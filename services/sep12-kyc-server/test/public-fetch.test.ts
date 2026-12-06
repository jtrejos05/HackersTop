import assert from "node:assert/strict";
import { test } from "node:test";

import { Keypair } from "@stellar/stellar-sdk";

import { fetchPublicText, isPublicAddress } from "../src/public-fetch.js";
import { signingKeyIn } from "../src/sep10.js";

test("only public unicast addresses count as public", () => {
  for (const ip of ["8.8.8.8", "207.246.114.85", "2606:4700:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.5",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "not-an-ip",
  ]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("client_domain fetches refuse hosts that resolve to the server's own network", async () => {
  await assert.rejects(fetchPublicText("https://localhost/.well-known/stellar.toml"), /public addresses/);
  await assert.rejects(fetchPublicText("http://example.org/.well-known/stellar.toml"), /https only/);
});

test("the SIGNING_KEY is read from the top level of a stellar.toml only", () => {
  const key = Keypair.random().publicKey();
  assert.equal(signingKeyIn(`VERSION = "2.7.0"\nSIGNING_KEY = "${key}" # wallet\n`), key);
  assert.equal(signingKeyIn(`[DOCUMENTATION]\nSIGNING_KEY = "${key}"\n`), undefined);
  assert.equal(signingKeyIn(`SIGNING_KEY = "GNOTAKEY"\n`), undefined);
});
