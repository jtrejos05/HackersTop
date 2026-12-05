/**
 * Customer files, kept by the verifier and never on the ledger. The records
 * and every upload are encrypted at rest with `DATA_KEY` (see vault.ts): a
 * copy of the data folder alone reveals no personal data. A sealed file and
 * a folder are enough for a reference server; production adds a database,
 * object storage, key management and access logs (Ley 1581 de 2012 in
 * Colombia, GDPR elsewhere).
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Hex, type EvidenceRecord } from "./attestation.js";
import type { Kind } from "./fields.js";
import type { BackgroundCheck } from "./background.js";
import type { Risk } from "./risk.js";
import { AccessLog } from "./audit.js";
import type { Vault } from "./vault.js";

/** SEP-12 customer status. */
export type Status = "NEEDS_INFO" | "PROCESSING" | "ACCEPTED" | "REJECTED";

export interface FileRef {
  sha256: string;
  size: number;
  mimetype: string;
}

/** An officer's approval of a file in review. */
export interface Approval {
  officer: string;
  at: string;
}

/** One attestation this server sent to identity-registry. */
export interface OnChainAttestation {
  subject: string;
  kind: Kind;
  level: number;
  subjectRef: string;
  evidenceHash: string;
  expiresAt: number;
  txHash?: string;
  revoked?: { reason: string; at: string; txHash?: string };
}

export interface Customer {
  id: string;
  account: string;
  memo?: string;
  type: string;
  fields: Record<string, string>;
  files: Record<string, FileRef>;
  fieldErrors: Record<string, string>;
  warnings: string[];
  status: Status;
  message?: string;
  callbackUrl?: string;
  createdAt: string;
  updatedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  /** When the customer accepted which version of the data processing authorization. */
  consent?: { version: string; at: string };
  /** Last background check an officer ran (Policía, Procuraduría). */
  background?: BackgroundCheck;
  /** Risk rating from the last automatic checks. */
  risk?: Risk;
  /** Approvals of the current review; cleared whenever the data changes. */
  approvals?: Approval[];
  evidence?: EvidenceRecord;
  attestations: OnChainAttestation[];
}

export class Store {
  private customers = new Map<string, Customer>();
  private readonly file: string;
  private readonly filesDir: string;
  /** Who accessed which file; see audit.ts. */
  readonly access: AccessLog;

  constructor(
    dir: string,
    private readonly vault: Vault,
  ) {
    this.file = join(dir, "customers.sealed");
    this.filesDir = join(dir, "files");
    mkdirSync(this.filesDir, { recursive: true });
    this.access = new AccessLog(dir);
    if (existsSync(join(dir, "customers.json"))) {
      throw new Error(`${dir}/customers.json holds unencrypted personal data; move it away and start again`);
    }
    if (existsSync(this.file)) {
      const list = JSON.parse(this.vault.open(readFileSync(this.file), "customers").toString("utf8")) as Customer[];
      for (const c of list) this.customers.set(c.id, c);
    }
  }

  private persist(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, this.vault.seal(Buffer.from(JSON.stringify([...this.customers.values()])), "customers"));
    renameSync(tmp, this.file);
  }

  all(): Customer[] {
    return [...this.customers.values()];
  }

  get(id: string): Customer | undefined {
    return this.customers.get(id);
  }

  find(account: string, memo: string | undefined, type: string): Customer | undefined {
    return this.all().find((c) => c.account === account && c.memo === memo && c.type === type);
  }

  ofAccount(account: string, memo: string | undefined): Customer[] {
    return this.all().filter((c) => c.account === account && c.memo === memo);
  }

  create(account: string, memo: string | undefined, type: string): Customer {
    const now = new Date().toISOString();
    const c: Customer = {
      id: randomUUID(),
      account,
      memo,
      type,
      fields: {},
      files: {},
      fieldErrors: {},
      warnings: [],
      status: "NEEDS_INFO",
      createdAt: now,
      updatedAt: now,
      attestations: [],
    };
    this.customers.set(c.id, c);
    this.persist();
    return c;
  }

  save(c: Customer): void {
    c.updatedAt = new Date().toISOString();
    this.customers.set(c.id, c);
    this.persist();
  }

  /** Erases a customer and its uploads (SEP-12 `DELETE /customer`). */
  erase(c: Customer): void {
    for (const f of Object.values(c.files)) {
      const stillUsed = this.all().some(
        (o) => o.id !== c.id && Object.values(o.files).some((g) => g.sha256 === f.sha256),
      );
      if (!stillUsed) rmSync(join(this.filesDir, f.sha256), { force: true });
    }
    this.customers.delete(c.id);
    this.persist();
  }

  saveFile(data: Buffer, mimetype: string): FileRef {
    const sha256 = sha256Hex(data);
    writeFileSync(join(this.filesDir, sha256), this.vault.seal(data, `file:${sha256}`));
    return { sha256, size: data.length, mimetype };
  }

  /** The decrypted upload; throws if it was altered on disk. */
  readFile(ref: FileRef): Buffer {
    const data = this.vault.open(readFileSync(join(this.filesDir, ref.sha256)), `file:${ref.sha256}`);
    if (sha256Hex(data) !== ref.sha256) throw new Error(`File ${ref.sha256} does not match its hash`);
    return data;
  }
}
