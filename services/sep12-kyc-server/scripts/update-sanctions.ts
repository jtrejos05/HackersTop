/**
 * Builds sanctions/snapshot.json.gz from the public sanctions lists:
 *
 * - OFAC SDN ("Lista Clinton" in Colombia): SDN.CSV and ALT.CSV from the
 *   Sanctions List Service of the US Treasury.
 * - UN Security Council Consolidated List (XML).
 *
 * Only what screening needs is kept: names and aliases of people and
 * organisations, the program, and the Colombian cédula and NIT numbers that
 * OFAC records in its remarks. Vessels and aircraft are left out.
 *
 * Usage: npm run sanctions:update [-- --from <folder with SDN.CSV, ALT.CSV, un.xml>]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import type { SanctionsEntry, SanctionsSnapshot } from "../src/sanctions.js";

const SOURCES = {
  sdn: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV",
  alt: "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV",
  un: "https://unsolprodfiles.blob.core.windows.net/publiclegacyxmlfiles/EN/consolidatedLegacyByPRN.xml",
};
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "sanctions", "snapshot.json.gz");

async function source(name: keyof typeof SOURCES, local: string | undefined, file: string) {
  if (local) return { text: readFileSync(join(local, file), "utf8"), published: undefined };
  const res = await fetch(SOURCES[name], { headers: { "user-agent": "sep12-kyc-server sanctions update" } });
  if (!res.ok) throw new Error(`${SOURCES[name]}: HTTP ${res.status}`);
  return { text: await res.text(), published: res.headers.get("last-modified") ?? undefined };
}

/** RFC 4180 rows; OFAC writes "-0-" for an empty field. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((f) => (f.trim() === "-0-" ? "" : f.trim())));
}

/** "MANCUSO GOMEZ, Salvatore" → also "Salvatore MANCUSO GOMEZ". */
function withNaturalOrder(name: string): string[] {
  const i = name.indexOf(", ");
  return i > 0 ? [name, `${name.slice(i + 2)} ${name.slice(0, i)}`] : [name];
}

function ids(remarks: string, label: RegExp): string[] {
  const out: string[] = [];
  for (const m of remarks.matchAll(label)) out.push(m[1]!.replace(/[^0-9A-Za-z]/g, ""));
  return out;
}

export function parseOfac(sdnCsv: string, altCsv: string): SanctionsEntry[] {
  const aliases = new Map<string, string[]>();
  for (const [ent, , type, name] of parseCsv(altCsv)) {
    if (!ent || !name || !/^(aka|fka|nka)$/i.test(type ?? "")) continue;
    aliases.set(ent, [...(aliases.get(ent) ?? []), name]);
  }
  const entries: SanctionsEntry[] = [];
  for (const [ent, name, type, program, , , , , , , , remarks = ""] of parseCsv(sdnCsv)) {
    if (!ent || !name || type === "vessel" || type === "aircraft") continue;
    const person = type === "individual";
    const names = [name, ...(aliases.get(ent) ?? [])].flatMap((n) => (person ? withNaturalOrder(n) : [n]));
    const cedulas = ids(remarks, /Cedula No\. ([0-9.]+) \(Colombia\)/g);
    const nits = ids(remarks, /NIT # ([0-9.-]+) \(Colombia\)/g).map((n) => n.slice(0, 9));
    entries.push({
      list: "OFAC SDN",
      ref: ent,
      type: person ? "person" : "org",
      names: [...new Set(names)],
      ...(program ? { program } : {}),
      ...(cedulas.length ? { cedulas } : {}),
      ...(nits.length ? { nits } : {}),
    });
  }
  return entries;
}

const decode = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
const tag = (block: string, name: string) =>
  [...block.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, "g"))].map((m) => decode(m[1]!)).filter(Boolean);

export function parseUn(xml: string): { entries: SanctionsEntry[]; generated?: string } {
  const entries: SanctionsEntry[] = [];
  for (const [kind, alias] of [
    ["INDIVIDUAL", "INDIVIDUAL_ALIAS"],
    ["ENTITY", "ENTITY_ALIAS"],
  ] as const) {
    for (const m of xml.matchAll(new RegExp(`<${kind}>([\\s\\S]*?)</${kind}>`, "g"))) {
      const b = m[1]!;
      const full = ["FIRST_NAME", "SECOND_NAME", "THIRD_NAME", "FOURTH_NAME"]
        .flatMap((t) => tag(b, t).slice(0, 1))
        .join(" ");
      const aliases = [...b.matchAll(new RegExp(`<${alias}>([\\s\\S]*?)</${alias}>`, "g"))]
        .filter((a) => !/<QUALITY>Low<\/QUALITY>/.test(a[1]!))
        .flatMap((a) => tag(a[1]!, "ALIAS_NAME"));
      const names = [...new Set([full, ...aliases].filter(Boolean))];
      if (names.length === 0) continue;
      entries.push({
        list: "UN",
        ref: tag(b, "REFERENCE_NUMBER")[0] ?? tag(b, "DATAID")[0]!,
        type: kind === "INDIVIDUAL" ? "person" : "org",
        names,
        ...(tag(b, "UN_LIST_TYPE")[0] ? { program: tag(b, "UN_LIST_TYPE")[0] } : {}),
      });
    }
  }
  return { entries, generated: /dateGenerated="([^"]+)"/.exec(xml)?.[1] };
}

async function main() {
  const i = process.argv.indexOf("--from");
  const local = i > 0 ? process.argv[i + 1] : undefined;
  const sdn = await source("sdn", local, "sdn.csv");
  const alt = await source("alt", local, "alt.csv");
  const un = await source("un", local, "un.xml");

  const ofac = parseOfac(sdn.text, alt.text);
  const unList = parseUn(un.text);
  const date = (d?: string) => (d ? new Date(d).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10));
  const snapshot: SanctionsSnapshot = {
    generated_at: new Date().toISOString().slice(0, 10),
    sources: [
      { list: "OFAC SDN", url: SOURCES.sdn, published: date(sdn.published), entries: ofac.length },
      { list: "UN", url: SOURCES.un, published: date(unList.generated ?? un.published), entries: unList.entries.length },
    ],
    entries: [...ofac, ...unList.entries],
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, gzipSync(JSON.stringify(snapshot), { level: 9 }));
  for (const s of snapshot.sources) console.log(`${s.list}: ${s.entries} entries, published ${s.published}`);
  const withIds = ofac.filter((e) => e.cedulas || e.nits).length;
  console.log(`OFAC entries with a Colombian cédula or NIT: ${withIds}`);
  console.log(`Wrote ${OUT}`);
}

if (/update-sanctions\.ts$/.test(process.argv[1] ?? "")) await main();
