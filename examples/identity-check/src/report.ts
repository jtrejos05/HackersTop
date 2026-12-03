/**
 * What the ledger says about one address, decided the same way the
 * contracts decide it. Pure functions: no network, so they can be tested.
 *
 * `identity-registry` counts an attestation only while its status is
 * `Verified` and its level reaches the level asked (`is_verified`).
 * `budget-treasury` accepts a donor, and with `payees` pays a recipient, that
 * holds such an attestation as `Kyc` or `Kyb` at the policy's `min_level`.
 */

export type Kind = "Kyc" | "Kyb";
export type Status = "None" | "Verified" | "Expired" | "Revoked" | "VerifierRemoved";

/** Where an address stands for one kind. */
export interface Standing {
  kind: Kind;
  status: Status;
  /** Present when the registry holds an attestation, valid or not. */
  level?: number;
  expiresAt?: bigint;
  verifier?: string;
}

/** A treasury's compliance policy (`compliance()`). */
export interface Policy {
  registry: string;
  minLevel: number;
  payees: boolean;
}

/** Decodes `status` and `attestation` results of the registry. */
export function toStanding(kind: Kind, status: unknown, attestation: unknown): Standing {
  const tag = (status as { tag?: string } | undefined)?.tag;
  if (!isStatus(tag)) throw new Error(`Unexpected status from the registry: ${JSON.stringify(status)}`);
  const s: Standing = { kind, status: tag };
  if (attestation) {
    const a = attestation as { level: number; expires_at: bigint; verifier: string };
    s.level = a.level;
    s.expiresAt = BigInt(a.expires_at);
    s.verifier = a.verifier;
  }
  return s;
}

/** Decodes the treasury's `compliance()` result: `undefined` means anyone may fund. */
export function toPolicy(compliance: unknown): Policy | undefined {
  if (!compliance) return undefined;
  const c = compliance as { registry: string; min_level: number; payees?: boolean };
  return { registry: c.registry, minLevel: c.min_level, payees: c.payees ?? false };
}

function isStatus(tag: unknown): tag is Status {
  return ["None", "Verified", "Expired", "Revoked", "VerifierRemoved"].includes(tag as string);
}

/** `is_verified(subject, kind, min_level)` of the registry. */
export function qualifies(s: Standing, minLevel: number): boolean {
  return s.status === "Verified" && (s.level ?? 0) >= minLevel;
}

/** Whether `fund` would accept money from this address. */
export function mayFund(standings: Standing[], policy: Policy | undefined): boolean {
  return !policy || standings.some((s) => qualifies(s, policy.minLevel));
}

/** Whether `Pay` would send money to this address. */
export function mayBePaid(standings: Standing[], policy: Policy | undefined): boolean {
  return !policy || !policy.payees || standings.some((s) => qualifies(s, policy.minLevel));
}

const LEVELS: Record<number, string> = { 1: "basic", 2: "enhanced" };

function describe(s: Standing): string {
  const what = s.kind === "Kyc" ? "KYC (person)" : "KYB (organisation)";
  if (s.status === "None") return `${what}: not verified`;
  const level = s.level === undefined ? "" : ` at level ${s.level} (${LEVELS[s.level] ?? "?"})`;
  const date = s.expiresAt === undefined ? "" : isoDate(s.expiresAt);
  const until = !date ? "" : s.status === "Verified" ? ` until ${date}` : s.status === "Expired" ? ` on ${date}` : "";
  const by = s.verifier ? `, by ${s.verifier}` : "";
  const status = s.status === "VerifierRemoved" ? "verifier no longer accredited" : s.status.toLowerCase();
  return `${what}: ${status}${level}${until}${by}`;
}

function isoDate(secs: bigint): string {
  return new Date(Number(secs) * 1000).toISOString().slice(0, 10);
}

/** Human-readable lines for the console. */
export function report(
  address: string,
  standings: Standing[],
  treasury?: { id: string; policy: Policy | undefined },
): string[] {
  const lines = [address, ...standings.map((s) => `  ${describe(s)}`)];
  if (!treasury) return lines;
  const { id, policy } = treasury;
  lines.push(`Treasury ${id}`);
  if (!policy) {
    lines.push("  No compliance policy: anyone may fund, and payees are not checked.");
    return lines;
  }
  const level = `level ${policy.minLevel} (${LEVELS[policy.minLevel] ?? "?"})`;
  lines.push(`  Requires verified donors at ${level}${policy.payees ? " and verified payees" : ""}.`);
  lines.push(`  May fund: ${mayFund(standings, policy) ? "yes" : "no (DonorNotVerified)"}`);
  if (policy.payees) {
    lines.push(`  May be paid: ${mayBePaid(standings, policy) ? "yes" : "no (PayeeNotVerified)"}`);
  }
  return lines;
}
