import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv, parseOfac, parseUn } from "../scripts/update-sanctions.js";
import { SanctionsList, type SanctionsEntry } from "../src/sanctions.js";

const list = (entries: SanctionsEntry[]) =>
  new SanctionsList({ generated_at: "2026-12-05", sources: [], entries });

test("OFAC rows keep names, aliases, program and Colombian ids; vessels are left out", () => {
  assert.deepEqual(parseCsv('1,"A, B",-0- ,"x ""y"""\n'), [["1", "A, B", "", 'x "y"']]);
  const sdn = [
    '8158,"MANCUSO GOMEZ, Salvatore","individual","SDNTK",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"DOB 17 Aug 1964; Cedula No. 6892624 (Colombia)."',
    '9000,"INVERSIONES EJEMPLO S.A.",-0- ,"SDNT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"NIT # 800197268-4 (Colombia)."',
    '9001,"SOME SHIP",vessel,"IRAN",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ',
  ].join("\n");
  const alt = '8158,1,"aka","EL MONO",-0- \n9000,2,"fka","EJEMPLO LTDA",-0- ';
  const [person, org, ...rest] = parseOfac(sdn, alt);
  assert.equal(rest.length, 0);
  assert.deepEqual(person, {
    list: "OFAC SDN",
    ref: "8158",
    type: "person",
    names: ["MANCUSO GOMEZ, Salvatore", "Salvatore MANCUSO GOMEZ", "EL MONO"],
    program: "SDNTK",
    cedulas: ["6892624"],
  });
  assert.equal(org!.type, "org");
  assert.deepEqual(org!.nits, ["800197268"]);
  assert.deepEqual(org!.names, ["INVERSIONES EJEMPLO S.A.", "EJEMPLO LTDA"]);
});

test("UN entries keep full names and good aliases, not low-quality ones", () => {
  const xml = `<CONSOLIDATED_LIST dateGenerated="2026-12-05T00:00:02Z"><INDIVIDUALS><INDIVIDUAL>
    <REFERENCE_NUMBER>QDi.001</REFERENCE_NUMBER><UN_LIST_TYPE>Al-Qaida</UN_LIST_TYPE>
    <FIRST_NAME>JOHN</FIRST_NAME><SECOND_NAME>DOE</SECOND_NAME><THIRD_NAME>SMITH</THIRD_NAME>
    <INDIVIDUAL_ALIAS><QUALITY>Good</QUALITY><ALIAS_NAME>Johnny Doe</ALIAS_NAME></INDIVIDUAL_ALIAS>
    <INDIVIDUAL_ALIAS><QUALITY>Low</QUALITY><ALIAS_NAME>Jo</ALIAS_NAME></INDIVIDUAL_ALIAS>
  </INDIVIDUAL></INDIVIDUALS><ENTITIES><ENTITY><REFERENCE_NUMBER>QDe.002</REFERENCE_NUMBER>
    <FIRST_NAME>ACME &amp; SONS</FIRST_NAME></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
  const { entries, generated } = parseUn(xml);
  assert.equal(generated, "2026-12-05T00:00:02Z");
  assert.deepEqual(entries[0]!.names, ["JOHN DOE SMITH", "Johnny Doe"]);
  assert.equal(entries[0]!.program, "Al-Qaida");
  assert.deepEqual(entries[1], { list: "UN", ref: "QDe.002", type: "org", names: ["ACME & SONS"] });
});

test("a name matches in any order, without accents, when it covers most of the listed name", () => {
  const l = list([
    { list: "OFAC SDN", ref: "1", type: "person", names: ["MANCUSO GOMEZ, Salvatore"] },
    { list: "OFAC SDN", ref: "2", type: "person", names: ["ROJAS MORENO, Ana Lucia"] },
  ]);
  const refs = (fields: Record<string, string>) => l.screen(fields).map((h) => h.ref);
  assert.deepEqual(refs({ first_name: "Salvatore", last_name: "Mancuso" }), ["1"]);
  assert.deepEqual(refs({ first_name: "SALVATORE", last_name: "MANCUSO GÓMEZ" }), ["1"]);
  // Two common words out of four are not enough: too many people share them.
  assert.deepEqual(refs({ first_name: "Ana", last_name: "Rojas" }), []);
  assert.deepEqual(refs({ first_name: "Salvatore", last_name: "" }), []);
  // Directors and shareholders of a foundation are screened too.
  assert.deepEqual(refs({ "organization.shareholder_name": "Lucía Pérez, Salvatore Mancuso Gómez" }), ["1"]);
});

test("Colombian cédulas and NITs recorded by OFAC match whatever the name", () => {
  const l = list([
    { list: "OFAC SDN", ref: "1", type: "person", names: ["X Y"], cedulas: ["6892624"] },
    { list: "OFAC SDN", ref: "2", type: "org", names: ["Z W"], nits: ["800197268"] },
  ]);
  const hit = l.screen({ first_name: "Otro", last_name: "Nombre", id_number: "6.892.624", id_country_code: "COL" });
  assert.deepEqual(hit.map((h) => [h.ref, h.by]), [["1", "cedula"]]);
  assert.deepEqual(l.screen({ id_number: "6892624", id_country_code: "VEN" }), []);
  const org = l.screen({
    "organization.registration_number": "800.197.268-4",
    "organization.address_country_code": "COL",
  });
  assert.deepEqual(org.map((h) => [h.ref, h.by]), [["2", "nit"]]);
});

test("the bundled snapshot is dated, has both lists and finds a known listed person", () => {
  const l = SanctionsList.load();
  assert.deepEqual(l.sources.map((s) => s.list), ["OFAC SDN", "UN"]);
  for (const s of l.sources) {
    assert.match(s.published, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(s.entries > 500, `${s.list} has ${s.entries} entries`);
  }
  assert.ok(l.screen({ first_name: "Salvatore", last_name: "Mancuso" }).some((h) => h.ref === "8158"));
  // The demo's example people and foundation are not on any list.
  for (const name of ["Ana María Gómez Restrepo", "Lucía Martínez", "Andrés Rojas"]) {
    assert.deepEqual(l.screen({ first_name: name, last_name: "" }), [], name);
  }
  assert.deepEqual(l.screen({ "organization.name": "Fundación Amigos del Comedor" }), []);
});
