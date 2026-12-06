/**
 * NIT (Colombian tax id) helpers, the same rules as the SEP-12 server
 * (services/sep12-kyc-server/src/validation.ts), and the public hash that
 * identity-registry holds for an organisation: sha256("kyb:COL:<NIT base>").
 */

const WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

export function nitCheckDigit(base: string): number {
  let sum = 0;
  for (let i = 0; i < base.length; i++) sum += Number(base[base.length - 1 - i]) * WEIGHTS[i]!;
  const r = sum % 11;
  return r > 1 ? 11 - r : r;
}

export type NitCheck =
  { ok: true; base: string; dv: number } | { ok: false; reason: "format" | "digit"; expected?: number };

/** Accepts `900123456-8`, `900.123.456-8` or `9001234568`. */
export function checkNit(input: string): NitCheck {
  const m = input
    .trim()
    .replace(/\s/g, "")
    .match(/^([\d.]{6,18})-?(\d)$/);
  if (!m) return { ok: false, reason: "format" };
  const base = m[1]!.replace(/\./g, "");
  if (base.length < 6 || base.length > 15) return { ok: false, reason: "format" };
  const expected = nitCheckDigit(base);
  return expected === Number(m[2]) ? { ok: true, base, dv: expected } : { ok: false, reason: "digit", expected };
}

export function formatNit(base: string, dv: number): string {
  return `${base.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
}

export async function kybSubjectRef(base: string, country = "COL"): Promise<string> {
  const data = new TextEncoder().encode(`kyb:${country}:${base}`);
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
