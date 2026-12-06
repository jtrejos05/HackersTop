import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { isDomain, value } from "../src/lib/foundation-toml";

const toml = readFileSync(
  new URL("../../../deployments/fundacion-demo/site/.well-known/stellar.toml", import.meta.url),
  "utf8",
);

test("the demo foundation's stellar.toml names its treasury, NIT and name", () => {
  assert.equal(value(toml, "TREASURY"), "CAZ4KEUW4JPB4WQSEH7JWP4GCKCOJOJPAM3TSIY3YVDOFMQHSS2NODRP");
  assert.equal(value(toml, "NIT"), "900123456-8");
  assert.equal(value(toml, "ORG_NAME", "DOCUMENTATION"), "Fundación Comedor La Esperanza (demo)");
  assert.equal(value(toml, "ORG_NAME"), undefined); // not at the top level
  assert.equal(value(`[DOCUMENTATION]\nTREASURY = "C"\n`, "TREASURY"), undefined);
});

test("a domain is a public host name", () => {
  assert.equal(isDomain("fundacion.rodion.com.co"), true);
  for (const s of ["localhost", "10.0.0.1", "fundacion.org:8080", "fundacion.org/x"])
    assert.equal(isDomain(s), false, s);
});
