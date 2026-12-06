/**
 * What happens to a customer file: checks on every submission, the SEP-12
 * view of it, the officer's decision and what that writes on chain.
 */
import { Keypair } from "@stellar/stellar-sdk";

import { evidenceHash, newSalt, subjectRef, type EvidenceRecord } from "./attestation.js";
import type { Config } from "./config.js";
import { customerType, type FieldSpec } from "./fields.js";
import type { Registry } from "./registry.js";
import type { Approval, Customer, OnChainAttestation, Store } from "./store.js";
import { assessRisk } from "./risk.js";
import { describeHit } from "./sanctions.js";
import { screen, validateFields } from "./validation.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function provided(c: Customer, name: string): boolean {
  return (c.fields[name] ?? "") !== "" || c.files[name] !== undefined;
}

/** Re-runs the automatic checks and sets the SEP-12 status. */
export function recompute(c: Customer, cfg: Config, today = new Date()): void {
  const t = customerType(c.type)!;
  c.fieldErrors = validateFields(c.fields, today);
  for (const [k, spec] of Object.entries(t.fields)) {
    const v = c.fields[k];
    if (spec.choices && v && !spec.choices.includes(v)) c.fieldErrors[k] = `Use one of: ${spec.choices.join(", ")}`;
  }
  const consent = c.fields.data_consent;
  if (consent && !c.fieldErrors.data_consent && c.consent?.version !== consent) {
    c.consent = { version: consent, at: today.toISOString() };
  }
  const hits = cfg.sanctions.screen(c.fields);
  const watched = screen(c.fields, cfg.watchlist);
  c.warnings = [...hits.map(describeHit), ...watched.map((n) => `Watchlist match: ${n}`)];
  c.risk = assessRisk(c.fields, hits, watched);
  const missing = Object.entries(t.fields).filter(([k, f]) => !f.optional && !provided(c, k));
  if (missing.length > 0 || Object.keys(c.fieldErrors).length > 0) {
    c.status = "NEEDS_INFO";
    c.message =
      Object.keys(c.fieldErrors).length > 0 ? "Some fields were rejected; correct them and submit again" : undefined;
  } else if (c.risk.level === "high" && t.level < 2) {
    // Enhanced due diligence. The message never says why: telling a customer
    // that they matched a sanctions list would tip them off.
    c.status = "NEEDS_INFO";
    c.message = `This profile needs enhanced verification: submit the ${c.type}-enhanced type, with documents`;
  } else {
    c.status = "PROCESSING";
    c.message = "Under review by a compliance officer";
  }
}

interface FieldView extends FieldSpec {
  status?: "ACCEPTED" | "PROCESSING" | "REJECTED";
  error?: string;
}

/** The SEP-12 `GET /customer` response. Never echoes the values. */
export function view(c: Customer | undefined, typeName: string) {
  const t = customerType(typeName)!;
  if (!c) return { status: "NEEDS_INFO", fields: t.fields };
  const fields: Record<string, FieldSpec> = {};
  const providedFields: Record<string, FieldView> = {};
  for (const [k, spec] of Object.entries(t.fields)) {
    if (!provided(c, k)) {
      fields[k] = spec;
      continue;
    }
    const error = c.fieldErrors[k];
    providedFields[k] = {
      ...spec,
      status: error
        ? "REJECTED"
        : c.status === "ACCEPTED"
          ? "ACCEPTED"
          : c.status === "REJECTED"
            ? "REJECTED"
            : "PROCESSING",
      ...(error ? { error } : {}),
    };
  }
  return {
    id: c.id,
    status: c.status,
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(Object.keys(providedFields).length ? { provided_fields: providedFields } : {}),
    ...(c.message ? { message: c.message } : {}),
  };
}

/** POSTs the customer's status to its callback URL, signed per SEP-12. */
export async function notify(c: Customer, cfg: Config): Promise<void> {
  if (!c.callbackUrl) return;
  const body = JSON.stringify(view(c, c.type));
  const ts = Math.floor(Date.now() / 1000);
  const host = new URL(c.callbackUrl).host;
  const sig = Buffer.from(Keypair.fromSecret(cfg.signingSecret).sign(Buffer.from(`${ts}.${host}.${body}`))).toString(
    "base64",
  );
  try {
    await fetch(c.callbackUrl, {
      method: "POST",
      headers: { "content-type": "application/json", Signature: `t=${ts}, s=${sig}` },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Best effort: the customer can always poll GET /customer.
  }
}

/**
 * An officer approves a file in review. Nothing goes on chain until
 * `cfg.approvals` different officers have approved it (four eyes); the last
 * approval accepts it.
 */
export async function approve(
  c: Customer,
  officer: string,
  cfg: Config,
  store: Store,
  registry: Registry,
): Promise<void> {
  if (c.status !== "PROCESSING") throw new HttpError(409, `Customer is ${c.status}, not PROCESSING`);
  const approvals = c.approvals ?? [];
  if (c.risk?.level === "high" && customerType(c.type)!.level < 2) {
    throw new HttpError(409, "A high-risk file is only accepted at the enhanced level");
  }
  if (approvals.some((a) => a.officer === officer)) {
    throw new HttpError(409, "You already approved this file; a different officer must approve it");
  }
  const next = [...approvals, { officer, at: new Date().toISOString() }];
  if (next.length < cfg.approvals) {
    c.approvals = next;
    store.save(c);
    return;
  }
  await accept(c, next, cfg, store, registry);
}

/** How an automatic acceptance is recorded in the evidence, in place of an officer. */
export const AUTOMATIC = "automatic (low risk)";

/**
 * A person whose automatic checks found nothing (low risk) is accepted
 * without an officer. Organizations always go to officers: their documents
 * and beneficial owners need a human.
 */
export function autoApprovable(c: Customer, cfg: Config): boolean {
  return (
    cfg.autoApproveLowRisk &&
    c.status === "PROCESSING" &&
    customerType(c.type)!.kind === "Kyc" &&
    c.risk?.level === "low" &&
    c.warnings.length === 0
  );
}

/** Accepts a low-risk person; if the chain fails, the file stays for the officers. */
export async function autoApprove(c: Customer, cfg: Config, store: Store, registry: Registry): Promise<boolean> {
  try {
    await accept(c, [{ officer: AUTOMATIC, at: new Date().toISOString() }], cfg, store, registry);
    return true;
  } catch {
    return false;
  }
}

/**
 * The file is accepted: the evidence is sealed and the subject attested on
 * chain. A foundation's treasury is attested as well, once the chain
 * confirms the authenticated account administers it. If anything fails, the
 * last approval is not kept and the file stays in review.
 */
async function accept(
  c: Customer,
  approvals: Approval[],
  cfg: Config,
  store: Store,
  registry: Registry,
): Promise<void> {
  const t = customerType(c.type)!;
  const decidedAt = new Date(approvals.at(-1)!.at);
  const record: EvidenceRecord = {
    version: 2,
    customer_id: c.id,
    account: c.memo ? `${c.account}:${c.memo}` : c.account,
    type: c.type,
    kind: t.kind,
    level: t.level,
    fields: c.fields,
    files: Object.fromEntries(Object.entries(c.files).map(([k, f]) => [k, f.sha256])),
    warnings: c.warnings,
    screened_against: cfg.sanctions.sources.map((s) => ({ list: s.list, published: s.published })),
    risk: c.risk ?? { level: "low", reasons: [] },
    consent: c.consent!,
    ...(c.background && c.background.document.number === c.fields.id_number ? { background: c.background } : {}),
    decision: "ACCEPTED",
    officers: approvals.map((a) => a.officer),
    decided_at: decidedAt.toISOString(),
    salt: newSalt(),
  };

  const subjects: string[] = [];
  // A memo means a shared (custodial) account: attesting the account would
  // vouch for every user behind it, so the decision stays off the ledger.
  if (!c.memo) subjects.push(c.account);
  const treasury = c.fields.stellar_treasury;
  if (t.kind === "Kyb" && treasury) {
    if (!(await registry.isTreasuryAdmin(treasury, c.account))) {
      throw new HttpError(409, "The authenticated account is not an admin of stellar_treasury");
    }
    subjects.push(treasury);
  }

  const claim = {
    kind: t.kind,
    level: t.level,
    subjectRef: subjectRef(t.kind, c.fields, cfg.subjectKey),
    evidenceHash: evidenceHash(record),
    expiresAt: Math.floor(decidedAt.getTime() / 1000) + cfg.validityDays * 24 * 60 * 60,
  };
  const attestations: OnChainAttestation[] = [];
  try {
    for (const subject of subjects) {
      const txHash = await registry.attest(subject, claim);
      attestations.push({ subject, ...claim, txHash });
    }
  } catch (e) {
    await undoPartial(c, attestations, registry, store);
    throw e;
  }

  c.status = "ACCEPTED";
  c.message = undefined;
  c.decidedAt = record.decided_at;
  c.decidedBy = record.officers.join(", ");
  c.approvals = approvals;
  c.evidence = record;
  c.attestations = attestations;
  store.save(c);
}

export function reject(c: Customer, officer: string, message: string, store: Store): void {
  if (c.status !== "PROCESSING") throw new HttpError(409, `Customer is ${c.status}, not PROCESSING`);
  c.status = "REJECTED";
  c.message = message || "The verification was not approved";
  c.decidedAt = new Date().toISOString();
  c.decidedBy = officer;
  c.approvals = [];
  store.save(c);
}

/**
 * An acceptance is all or nothing: when a later attestation fails, the ones
 * already on chain are revoked and the file stays in review. Each one is
 * recorded, so a revocation that fails too can still be done by `revokeAll`.
 */
async function undoPartial(
  c: Customer,
  written: OnChainAttestation[],
  registry: Registry,
  store: Store,
): Promise<void> {
  if (written.length === 0) return;
  c.attestations.push(...written);
  store.save(c);
  try {
    await revokeAll(c, "aborted", registry);
  } finally {
    store.save(c);
  }
}

/** Revokes every active on-chain attestation of the customer. */
export async function revokeAll(c: Customer, reason: string, registry: Registry): Promise<void> {
  for (const a of c.attestations) {
    if (a.revoked) continue;
    const txHash = await registry.revoke(a.subject, a.kind, reason);
    a.revoked = { reason, at: new Date().toISOString(), txHash };
  }
}
