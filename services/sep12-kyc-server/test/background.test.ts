import assert from "node:assert/strict";
import { test } from "node:test";

import { backgroundProvider, DemoProvider, DEMO_RECORDS_ID, docTypeOf, VerifikProvider } from "../src/background.js";

/** A fetch that answers like Verifik's documented examples, and records what it was asked. */
function fakeVerifik(answers: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization") });
    const a = answers[u.pathname] ?? { status: 404, body: { code: "NotFound" } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const CLEAR_POLICIA = {
  data: {
    documentType: "CC",
    documentNumber: "123456789",
    details:
      "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES DE ACUERDO CON EL ARTÍCULO 248 DE LA CONSTITUCIÓN POLÍTICA DE COLOMBIA",
  },
  signature: { dateTime: "x", message: "y" },
};

test("Verifik: a clean answer from both sources, with the token and the document in the request", async () => {
  const { fetchImpl, calls } = fakeVerifik({
    "/v2/co/policia/consultar": { body: CLEAR_POLICIA },
    "/v2/co/procuraduria/antecedentes": { body: { data: { hasRecord: false, antecedentes: [] } } },
  });
  const results = await new VerifikProvider("tok", fetchImpl).check("CC", "123456789");
  assert.deepEqual(results, [
    { source: "policia", status: "clear", summary: "NO TIENE ASUNTOS PENDIENTES CON LAS AUTORIDADES JUDICIALES" },
    { source: "procuraduria", status: "clear", summary: "No registra sanciones ni inhabilidades" },
  ]);
  assert.ok(calls.every((c) => c.auth === "Bearer tok"));
  assert.ok(calls.every((c) => c.url.includes("documentType=CC&documentNumber=123456789")));
});

test("Verifik: records, errors and odd answers are reported, never read as clean", async () => {
  const { fetchImpl } = fakeVerifik({
    "/v2/co/policia/consultar": { status: 409, body: { code: "captcha_failed" } },
    "/v2/co/procuraduria/antecedentes": { body: { data: { hasRecord: true, antecedentes: [{}, {}] } } },
  });
  const [policia, procuraduria] = await new VerifikProvider("tok", fetchImpl).check("CC", "1");
  assert.deepEqual(policia, {
    source: "policia",
    status: "unavailable",
    summary: "The provider answered 409 captcha_failed",
  });
  assert.deepEqual(procuraduria, {
    source: "procuraduria",
    status: "records",
    summary: "Registra antecedentes (2 registros)",
  });

  const odd = fakeVerifik({
    "/v2/co/policia/consultar": { body: { data: { details: "REGISTRA ASUNTOS PENDIENTES" } } },
    "/v2/co/procuraduria/antecedentes": { body: { data: {} } },
  });
  const [p2, q2] = await new VerifikProvider("tok", odd.fetchImpl).check("CE", "1");
  assert.equal(p2!.status, "records");
  assert.equal(q2!.status, "unavailable");
  // Passports: the Procuraduría is not asked.
  const pa = fakeVerifik({ "/v2/co/policia/consultar": { body: CLEAR_POLICIA } });
  const [, q3] = await new VerifikProvider("tok", pa.fetchImpl).check("PA", "X1");
  assert.equal(q3!.status, "unavailable");
  assert.equal(pa.calls.length, 1);
});

test("the provider comes from the environment, and the demo one says it is simulated", async () => {
  assert.equal(backgroundProvider({})!.name, "demo");
  assert.equal(backgroundProvider({ VERIFIK_TOKEN: "t" })!.name, "verifik");
  assert.equal(backgroundProvider({ VERIFIK_TOKEN: "t", BACKGROUND_CHECKS: "off" }), undefined);
  const demo = new DemoProvider();
  assert.ok((await demo.check("CC", "52123456")).every((r) => r.status === "clear" && /simulado/.test(r.summary)));
  assert.ok((await demo.check("CC", DEMO_RECORDS_ID)).every((r) => r.status === "records"));
  assert.equal(docTypeOf("cedula_ciudadania"), "CC");
  assert.equal(docTypeOf("national_id"), undefined);
});
