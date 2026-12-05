/**
 * Risk rating of a customer file, the core of a SARLAFT-style risk-based
 * approach. A high-risk file needs enhanced due diligence: it is only
 * accepted at the enhanced level, with documents, and the customer is told
 * so without being told why (no tipping off).
 */
import type { SanctionsHit } from "./sanctions.js";

export type RiskLevel = "low" | "medium" | "high";

export interface Risk {
  level: RiskLevel;
  /** Codes, e.g. `pep`, `sanctions_match`, `high_risk_country:IRN`, `funds_origin_other`. */
  reasons: string[];
}

/** FATF "high-risk jurisdictions subject to a call for action". */
export const HIGH_RISK_COUNTRIES = ["PRK", "IRN", "MMR"];

export function assessRisk(
  fields: Record<string, string>,
  sanctions: SanctionsHit[],
  watchlist: string[],
): Risk {
  const high: string[] = [];
  const medium: string[] = [];
  if (sanctions.length > 0) high.push("sanctions_match");
  if (watchlist.length > 0) high.push("watchlist_match");
  if (fields.pep === "yes") high.push("pep");
  const countries = new Set(
    [fields.address_country_code, fields.id_country_code, fields["organization.address_country_code"]].filter(Boolean),
  );
  for (const c of countries) if (HIGH_RISK_COUNTRIES.includes(c!)) high.push(`high_risk_country:${c}`);
  if (fields.funds_origin === "other") medium.push("funds_origin_other");
  if (fields.funds_origin === "public_funds") medium.push("funds_origin_public");
  return {
    level: high.length > 0 ? "high" : medium.length > 0 ? "medium" : "low",
    reasons: [...high, ...medium],
  };
}
