/**
 * Screening against the public sanctions lists: OFAC SDN ("Lista Clinton")
 * and the UN Security Council Consolidated List, from a dated snapshot that
 * `npm run sanctions:update` rebuilds (sanctions/snapshot.json.gz).
 *
 * A hit never rejects anyone: it is a warning for the officer, who decides.
 * - An id number match (Colombian cédula or NIT recorded by OFAC) is strong.
 * - A name match needs two or more words in common, covering at least two
 *   thirds of the longer name, in any order: "Salvatore Mancuso" matches
 *   "MANCUSO GOMEZ, Salvatore", "Ana Rojas" does not match "ROJAS MORENO,
 *   Ana Lucia".
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { parseNit } from "./validation.js";

export interface SanctionsEntry {
  list: string;
  /** The list's own reference: OFAC entity number, UN reference number. */
  ref: string;
  type: "person" | "org";
  names: string[];
  program?: string;
  cedulas?: string[];
  /** NIT base, without check digit. */
  nits?: string[];
}

export interface SanctionsSource {
  list: string;
  url: string;
  /** Publication date of the list the snapshot was built from. */
  published: string;
  entries: number;
}

export interface SanctionsSnapshot {
  generated_at: string;
  sources: SanctionsSource[];
  entries: SanctionsEntry[];
}

export interface SanctionsHit {
  list: string;
  ref: string;
  name: string;
  program?: string;
  by: "cedula" | "nit" | "name";
}

export const BUNDLED_SNAPSHOT = fileURLToPath(new URL("../sanctions/snapshot.json.gz", import.meta.url));

const NOISE = new Set(["de", "del", "la", "las", "los", "y", "e", "the", "of", "and", "sa", "sas", "ltda", "s", "a"]);

export function nameTokens(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !NOISE.has(t));
}

function nameMatches(customer: Set<string>, listed: Set<string>): boolean {
  if (customer.size < 2 || listed.size < 2) return false;
  const [small, large] = customer.size <= listed.size ? [customer, listed] : [listed, customer];
  for (const t of small) if (!large.has(t)) return false;
  return small.size * 3 >= large.size * 2;
}

const loaded = new Map<string, SanctionsList>();

export class SanctionsList {
  private readonly byToken = new Map<string, number[]>();
  private readonly byCedula = new Map<string, number[]>();
  private readonly byNit = new Map<string, number[]>();
  private readonly tokens: Set<string>[][];

  constructor(readonly snapshot: SanctionsSnapshot) {
    const add = (map: Map<string, number[]>, key: string, i: number) => map.set(key, [...(map.get(key) ?? []), i]);
    this.tokens = snapshot.entries.map((e, i) => {
      for (const c of e.cedulas ?? []) add(this.byCedula, c, i);
      for (const n of e.nits ?? []) add(this.byNit, n, i);
      return e.names.map((n) => {
        const set = new Set(nameTokens(n));
        for (const t of set) add(this.byToken, t, i);
        return set;
      });
    });
  }

  /** Loads a snapshot once per process, however many times it is asked for. */
  static load(path = BUNDLED_SNAPSHOT): SanctionsList {
    let list = loaded.get(path);
    if (!list) {
      list = new SanctionsList(JSON.parse(gunzipSync(readFileSync(path)).toString("utf8")) as SanctionsSnapshot);
      loaded.set(path, list);
    }
    return list;
  }

  get sources(): SanctionsSource[] {
    return this.snapshot.sources;
  }

  /** Every listed person or organisation that the customer's names or id numbers match. */
  screen(fields: Record<string, string>): SanctionsHit[] {
    const hits = new Map<number, SanctionsHit["by"]>();
    const id = (fields.id_number ?? "").replace(/[^0-9]/g, "");
    if (id && (fields.id_country_code ?? fields.address_country_code) === "COL") {
      for (const i of this.byCedula.get(id) ?? []) hits.set(i, "cedula");
    }
    const nit = parseNit(fields["organization.registration_number"] ?? "")?.base;
    if (nit && fields["organization.address_country_code"] === "COL") {
      for (const i of this.byNit.get(nit) ?? []) hits.set(i, "nit");
    }
    const names = [
      [fields.first_name, fields.last_name].filter(Boolean).join(" "),
      fields["organization.name"] ?? "",
      fields["organization.director_name"] ?? "",
      ...(fields["organization.shareholder_name"] ?? "").split(","),
    ];
    for (const name of names) {
      const mine = new Set(nameTokens(name));
      if (mine.size < 2) continue;
      // Candidates share at least one word with the customer's name.
      const candidates = new Set([...mine].flatMap((t) => this.byToken.get(t) ?? []));
      for (const i of candidates) {
        if (!hits.has(i) && this.tokens[i]!.some((listed) => nameMatches(mine, listed))) hits.set(i, "name");
      }
    }
    return [...hits].map(([i, by]) => {
      const e = this.snapshot.entries[i]!;
      return { list: e.list, ref: e.ref, name: e.names[0]!, ...(e.program ? { program: e.program } : {}), by };
    });
  }
}

/** "OFAC SDN 8158 «MANCUSO GOMEZ, Salvatore» (SDNTK), by cédula" */
export function describeHit(h: SanctionsHit): string {
  const by = { cedula: "cédula", nit: "NIT", name: "name" }[h.by];
  return `Sanctions match: ${h.list} ${h.ref} «${h.name}»${h.program ? ` (${h.program})` : ""}, by ${by}`;
}
