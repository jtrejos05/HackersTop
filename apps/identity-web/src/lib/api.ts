/**
 * The verifier's API (services/sep12-kyc-server): SEP-10 sign-in, the SEP-12
 * customer file, and the compliance officer's review. Same origin as the app.
 */
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

export type CustomerStatus = "NEEDS_INFO" | "PROCESSING" | "ACCEPTED" | "REJECTED";

export interface FieldSpec {
  type: "string" | "date" | "binary" | "number";
  description: string;
  choices?: string[];
  optional?: boolean;
  status?: "ACCEPTED" | "PROCESSING" | "REJECTED";
  error?: string;
}

export interface CustomerView {
  id?: string;
  status: CustomerStatus;
  fields?: Record<string, FieldSpec>;
  provided_fields?: Record<string, FieldSpec>;
  message?: string;
}

export interface Attestation {
  subject: string;
  kind: "Kyc" | "Kyb";
  level: number;
  subjectRef: string;
  evidenceHash: string;
  expiresAt: number;
  txHash?: string;
  revoked?: { reason: string; at: string; txHash?: string };
}

/** A file in the review queue: enough to pick it, no personal data. */
export interface QueueItem {
  id: string;
  type: string;
  status: CustomerStatus;
  name: string;
  alerts: number;
  risk: RiskLevel;
  approvals: { officer: string; at: string }[];
  created_at: string;
  updated_at: string;
}

export type RiskLevel = "low" | "medium" | "high";

/** A file once an officer opens it; the server records the opening. */
export interface OfficerCustomer {
  id: string;
  account: string;
  type: string;
  status: CustomerStatus;
  risk: { level: RiskLevel; reasons: string[] };
  consent?: { version: string; at: string };
  background?: BackgroundCheck;
  fields: Record<string, string>;
  files: Record<string, { sha256: string; size: number; mimetype: string }>;
  field_errors: Record<string, string>;
  warnings: string[];
  /** Officers who approved the current review; it is attested when enough have. */
  approvals: { officer: string; at: string }[];
  attestations: Attestation[];
  created_at: string;
  updated_at: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "No hay conexión con el verificador. ¿Está corriendo el servidor?");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Error ${res.status}`);
  return body;
}

// ---- SEP-10 ----

/** Signs the server's challenge with the account key and returns the session token. */
export async function signIn(kp: Keypair): Promise<string> {
  const challenge = await call<{ transaction: string; network_passphrase: string }>(`/auth?account=${kp.publicKey()}`);
  const tx = TransactionBuilder.fromXDR(challenge.transaction, challenge.network_passphrase);
  tx.sign(kp);
  const { token } = await call<{ token: string }>("/auth", {
    method: "POST",
    body: JSON.stringify({ transaction: tx.toXDR() }),
  });
  return token;
}

// ---- SEP-12 ----

export function getCustomer(token: string, type: string): Promise<CustomerView> {
  return call(`/customer?type=${encodeURIComponent(type)}`, { token });
}

/** The verified customer's name and id, for its donation certificate; only to the account itself. */
export interface CertificateData {
  kind: "Kyc" | "Kyb";
  level: number;
  name: string;
  document: { type: string; number: string };
  evidence_hash?: string;
}

export function certificate(token: string): Promise<CertificateData> {
  return call("/customer/certificate", { token });
}

export function putCustomer(
  token: string,
  type: string,
  fields: Record<string, string>,
  files: Record<string, File>,
): Promise<{ id: string }> {
  const form = new FormData();
  form.set("type", type);
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  for (const [k, f] of Object.entries(files)) form.set(k, f);
  return call("/customer", { method: "PUT", body: form, token });
}

// ---- Officer ----

const officer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Who owns this token, and how many different officers must approve a file. */
export interface Officer {
  name: string;
  approvals_required: number;
  /** The sanctions lists the server screens against, with their publication dates. */
  sanctions_lists: { list: string; published: string; entries: number }[];
  /** Who runs background checks, or null when they are off. */
  background_checks: { provider: string; simulated: boolean } | null;
}

export interface BackgroundCheck {
  at: string;
  by: string;
  provider: string;
  simulated: boolean;
  document: { type: string; number: string };
  results: { source: "policia" | "procuraduria"; status: "clear" | "records" | "unavailable"; summary: string }[];
}

export function backgroundCheck(token: string, id: string): Promise<BackgroundCheck> {
  return call(`/admin/customers/${id}/background-check`, { method: "POST", headers: officer(token) });
}

export function me(token: string): Promise<Officer> {
  return call("/admin/me", { headers: officer(token) });
}

export function listCustomers(token: string): Promise<QueueItem[]> {
  return call("/admin/customers", { headers: officer(token) });
}

export function openCustomer(token: string, id: string): Promise<OfficerCustomer> {
  return call(`/admin/customers/${id}`, { headers: officer(token) });
}

export interface AccessEntry {
  at: string;
  by: string;
  action:
    | "view"
    | "view_file"
    | "view_evidence"
    | "approve"
    | "reject"
    | "revoke"
    | "background_check"
    | "erased_by_customer";
  detail?: string;
  hash: string;
}

export interface AccessLogView {
  entries: AccessEntry[];
  chain_intact: boolean;
  /** The last hash of the whole log anchored on chain. */
  anchor: { at: string; index: number; hash: string; tx?: string } | null;
}

export function accessLog(token: string, id: string): Promise<AccessLogView> {
  return call(`/admin/customers/${id}/access`, { headers: officer(token) });
}

export function decide(
  token: string,
  id: string,
  decision: "ACCEPTED" | "REJECTED",
  message?: string,
): Promise<{ status: CustomerStatus; attestations: Attestation[] }> {
  return call(`/admin/customers/${id}/decision`, {
    method: "POST",
    headers: officer(token),
    body: JSON.stringify({ decision, message }),
  });
}

export function revoke(token: string, id: string, reason: string): Promise<{ attestations: Attestation[] }> {
  return call(`/admin/customers/${id}/revoke`, {
    method: "POST",
    headers: officer(token),
    body: JSON.stringify({ reason }),
  });
}

export async function fileUrl(token: string, id: string, field: string): Promise<string> {
  const res = await fetch(`/admin/customers/${id}/files/${encodeURIComponent(field)}`, { headers: officer(token) });
  if (!res.ok) throw new ApiError(res.status, "No se pudo abrir el archivo");
  return URL.createObjectURL(await res.blob());
}
