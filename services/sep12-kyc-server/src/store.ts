/**
 * Customer files, kept by the verifier and never on the ledger. A JSON file
 * and a folder of uploads are enough for a reference server; production needs
 * an encrypted database and object storage, with access logs (Ley 1581 de
 * 2012 in Colombia, GDPR elsewhere).
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { sha256Hex, type EvidenceRecord } from "./attestation.js";
import type { Kind } from "./fields.js";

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
  /** Approvals of the current review; cleared whenever the data changes. */
  approvals?: Approval[];
  evidence?: EvidenceRecord;
  attestations: OnChainAttestation[];
}

export class Store {
  private customers = new Map<string, Customer>();
  private readonly file: string;
  private readonly filesDir: string;

  constructor(private readonly dir: string) {
    this.file = join(dir, "customers.json");
    this.filesDir = join(dir, "files");
    mkdirSync(this.filesDir, { recursive: true });
    if (existsSync(this.file)) {
      const list = JSON.parse(readFileSync(this.file, "utf8")) as Customer[];
      for (const c of list) this.customers.set(c.id, c);
    }
  }

  private persist(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.customers.values()], null, 2));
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
    writeFileSync(join(this.filesDir, sha256), data);
    return { sha256, size: data.length, mimetype };
  }

  filePath(ref: FileRef): string {
    return join(this.filesDir, ref.sha256);
  }
}
