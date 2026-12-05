/**
 * Who looked at which customer file, and what they decided (Ley 1581 de 2012
 * asks the verifier to know who accesses personal data). Append-only JSON
 * lines, each one carrying the hash of the previous one: deleting or editing
 * an entry breaks the chain, and `verify` says where.
 *
 * Entries hold ids, officer names and actions, never personal data.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { canonicalJson, sha256Hex } from "./attestation.js";

export type AccessAction =
  | "view"
  | "view_file"
  | "view_evidence"
  | "approve"
  | "reject"
  | "revoke"
  | "background_check"
  | "erased_by_customer";

export interface AccessEntry {
  at: string;
  /** Officer name, or `customer` for the customer's own actions. */
  by: string;
  action: AccessAction;
  customer: string;
  detail?: string;
  prev: string;
  hash: string;
}

const GENESIS = "0".repeat(64);

export class AccessLog {
  private readonly file: string;
  private entries: AccessEntry[] = [];

  constructor(dir: string) {
    this.file = join(dir, "access.log");
    if (existsSync(this.file)) {
      this.entries = readFileSync(this.file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as AccessEntry);
    }
  }

  record(by: string, action: AccessAction, customer: string, detail?: string): AccessEntry {
    const prev = this.entries.at(-1)?.hash ?? GENESIS;
    const body = { at: new Date().toISOString(), by, action, customer, ...(detail ? { detail } : {}), prev };
    const entry = { ...body, hash: sha256Hex(canonicalJson(body)) };
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    this.entries.push(entry);
    return entry;
  }

  forCustomer(id: string): AccessEntry[] {
    return this.entries.filter((e) => e.customer === id);
  }

  /** The index of the first entry that does not chain, or -1 if the log is intact. */
  verify(): number {
    let prev = GENESIS;
    for (let i = 0; i < this.entries.length; i++) {
      const { hash, ...body } = this.entries[i]!;
      if (body.prev !== prev || sha256Hex(canonicalJson(body)) !== hash) return i;
      prev = hash;
    }
    return -1;
  }
}
