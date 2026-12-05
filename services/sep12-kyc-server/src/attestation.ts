/**
 * The hashes that go on the ledger. See docs/identity.md, section 4.
 *
 * - `subject_ref` ties an address to a real-world identifier without
 *   revealing it. For an organisation it is a plain SHA-256 of its
 *   registration number, so any donor who knows a foundation's NIT can
 *   recompute it. For a person it is an HMAC under this verifier's key, so
 *   nobody else can link it back to an id number.
 * - `evidence_hash` commits to the verifier's record of the review, which it
 *   shows auditors on request.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

import type { Kind } from "./fields.js";
import type { BackgroundCheck } from "./background.js";
import type { Risk } from "./risk.js";
import { parseNit } from "./validation.js";

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Canonical form of a registration number: the NIT base in Colombia, else upper-case letters and digits. */
export function canonicalRegistration(country: string, registration: string): string {
  if (country === "COL") {
    const nit = parseNit(registration);
    if (!nit) throw new Error("Invalid NIT");
    return nit.base;
  }
  return registration.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** `sha256("kyb:<country>:<registration>")`, e.g. `kyb:COL:900123456`. Public by design. */
export function kybSubjectRef(country: string, registration: string): string {
  return sha256Hex(`kyb:${country}:${canonicalRegistration(country, registration)}`);
}

/** `hmac-sha256(key, "kyc:<country>:<id type>:<id number>")`. Only the verifier can link it to a person. */
export function kycSubjectRef(key: string, country: string, idType: string, idNumber: string): string {
  const id = idNumber.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return createHmac("sha256", key).update(`kyc:${country}:${idType}:${id}`).digest("hex");
}

export function subjectRef(kind: Kind, fields: Record<string, string>, key: string): string {
  if (kind === "Kyb") {
    return kybSubjectRef(
      fields["organization.address_country_code"]!,
      fields["organization.registration_number"]!,
    );
  }
  return kycSubjectRef(
    key,
    fields.id_country_code ?? fields.address_country_code!,
    fields.id_type!,
    fields.id_number!,
  );
}

/** JSON with sorted keys, so the same record always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export interface EvidenceRecord {
  /** 2 since the record names every approving officer. */
  version: 2;
  customer_id: string;
  account: string;
  type: string;
  kind: Kind;
  level: number;
  fields: Record<string, string>;
  /** Field name to the SHA-256 of the uploaded file. */
  files: Record<string, string>;
  warnings: string[];
  /** The sanctions lists, and their publication dates, that the file was screened against. */
  screened_against: { list: string; published: string }[];
  /** Risk rating when the file was accepted, and why. */
  risk: Risk;
  /** The data processing authorization the customer gave, and when. */
  consent: { version: string; at: string };
  /** The background check of the person's current document, if an officer ran one. */
  background?: BackgroundCheck;
  decision: "ACCEPTED";
  /** The officers who approved, in order; the last one's approval is `decided_at`. */
  officers: string[];
  decided_at: string;
  /** Random, so the hash cannot be confirmed by guessing the fields. */
  salt: string;
}

export function newSalt(): string {
  return randomBytes(16).toString("hex");
}

export function evidenceHash(record: EvidenceRecord): string {
  return sha256Hex(canonicalJson(record));
}
