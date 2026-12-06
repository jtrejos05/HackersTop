/**
 * Who looked at which customer file, and what they decided (Ley 1581 de 2012
 * asks the verifier to know who accesses personal data). Append-only JSON
 * lines, each one carrying the hash of the previous one: deleting or editing
 * an entry breaks the chain, and `verify` says where.
 *
 * Entries hold ids, officer names and actions, never personal data.
 *
 * Whoever controls the disk could still rewrite the whole chain, so the
 * latest hash is anchored on chain from time to time (`anchorAccessLog`):
 * a rewritten log no longer contains the anchored hash.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { canonicalJson, sha256Hex } from "./attestation.js";
import type { Registry } from "./registry.js";

export type AccessAction =
  "view" | "view_file" | "view_evidence" | "approve" | "reject" | "revoke" | "background_check" | "erased_by_customer";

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

/** A hash of the log published on chain. */
export interface Anchor {
  at: string;
  /** Index of the entry whose hash was anchored. */
  index: number;
  hash: string;
  /** The transaction, when the anchor went on chain. */
  tx?: string;
}

const GENESIS = "0".repeat(64);

function readLines<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as T);
}

export class AccessLog {
  private readonly file: string;
  private readonly anchorFile: string;
  private entries: AccessEntry[] = [];
  private anchors: Anchor[] = [];

  constructor(dir: string) {
    this.file = join(dir, "access.log");
    this.anchorFile = join(dir, "access.anchors");
    this.entries = readLines(this.file);
    this.anchors = readLines(this.anchorFile);
  }

  get size(): number {
    return this.entries.length;
  }

  head(): { index: number; hash: string } | undefined {
    const last = this.entries.at(-1);
    return last && { index: this.entries.length - 1, hash: last.hash };
  }

  /** Whether some entry of this log has `hash`. */
  contains(hash: string): boolean {
    return this.entries.some((e) => e.hash === hash);
  }

  lastAnchor(): Anchor | undefined {
    return this.anchors.at(-1);
  }

  addAnchor(a: Anchor): Anchor {
    appendFileSync(this.anchorFile, `${JSON.stringify(a)}\n`);
    this.anchors.push(a);
    return a;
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

/** Anchors the log's latest hash on chain, if it changed since the last anchor. */
export async function anchorAccessLog(log: AccessLog, registry: Registry): Promise<Anchor | undefined> {
  const head = log.head();
  if (!head || head.hash === log.lastAnchor()?.hash) return undefined;
  const tx = await registry.anchor(head.hash);
  return log.addAnchor({ at: new Date().toISOString(), ...head, ...(tx ? { tx } : {}) });
}
