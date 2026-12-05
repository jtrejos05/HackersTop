/**
 * Automatic checks run on every submission. They reject what is plainly
 * wrong (an invalid NIT, a minor, a malformed email) so that compliance
 * officers only review plausible files. They never accept anyone on their
 * own: acceptance is always a person's decision.
 */

/** DIAN weights for the NIT check digit, applied from the rightmost digit. */
const NIT_WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/** Check digit of a Colombian NIT, as computed by the DIAN (módulo 11). */
export function nitCheckDigit(base: string): number {
  const digits = base.replace(/\D/g, "");
  if (digits.length === 0 || digits.length > NIT_WEIGHTS.length) {
    throw new Error("A NIT has between 1 and 15 digits");
  }
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const d = Number(digits[digits.length - 1 - i]);
    sum += d * NIT_WEIGHTS[i]!;
  }
  const r = sum % 11;
  return r > 1 ? 11 - r : r;
}

/**
 * Splits a NIT written as `900123456-7`, `900.123.456-7` or `9001234567`
 * into its base and check digit, and checks the digit.
 */
export function parseNit(input: string): { base: string; dv: number } | undefined {
  const m = input.trim().match(/^([\d.]{6,18})-?(\d)$/);
  if (!m) return undefined;
  const base = m[1]!.replace(/\./g, "");
  const dv = Number(m[2]);
  if (base.length < 6 || base.length > 15) return undefined;
  return nitCheckDigit(base) === dv ? { base, dv } : undefined;
}

export function ageOn(birthDate: string, today: Date): number | undefined {
  const m = birthDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const born = new Date(Date.UTC(y, mo - 1, d));
  if (born.getUTCMonth() !== mo - 1 || born.getUTCDate() !== d) return undefined;
  let age = today.getUTCFullYear() - y;
  const before =
    today.getUTCMonth() < mo - 1 || (today.getUTCMonth() === mo - 1 && today.getUTCDate() < d);
  if (before) age--;
  return age;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALPHA3 = /^[A-Z]{3}$/;

/** Field name to the reason it was rejected. Empty when everything passes. */
export type FieldErrors = Record<string, string>;

/** Checks the fields that are present; missing ones are reported elsewhere. */
export function validateFields(fields: Record<string, string>, today = new Date()): FieldErrors {
  const errors: FieldErrors = {};
  const has = (k: string) => fields[k] !== undefined && fields[k] !== "";

  for (const k of ["first_name", "last_name", "organization.name", "organization.director_name"]) {
    if (has(k) && (fields[k]!.trim().length < 2 || fields[k]!.length > 120)) {
      errors[k] = "Must be between 2 and 120 characters";
    }
  }
  for (const k of ["email_address", "organization.email"]) {
    if (has(k) && !EMAIL.test(fields[k]!)) errors[k] = "Not a valid email address";
  }
  for (const k of ["address_country_code", "id_country_code", "organization.address_country_code"]) {
    if (has(k) && !ALPHA3.test(fields[k]!)) errors[k] = "Use an ISO 3166-1 alpha-3 code, e.g. COL";
  }
  if (has("birth_date")) {
    const age = ageOn(fields.birth_date!, today);
    if (age === undefined || age > 120) errors.birth_date = "Use a valid date, YYYY-MM-DD";
    else if (age < 18) errors.birth_date = "Donors must be at least 18 years old";
  }
  if (has("id_number")) {
    const id = fields.id_number!.replace(/[.\s]/g, "");
    const type = fields.id_type;
    if (type === "cedula_ciudadania" && !/^\d{6,10}$/.test(id)) {
      errors.id_number = "A cédula de ciudadanía has 6 to 10 digits";
    } else if (!/^[A-Za-z0-9-]{4,20}$/.test(id)) {
      errors.id_number = "Use 4 to 20 letters or digits";
    }
  }
  if (has("organization.registration_number")) {
    const country = fields["organization.address_country_code"];
    const reg = fields["organization.registration_number"]!;
    if (country === "COL") {
      if (!parseNit(reg)) {
        errors["organization.registration_number"] =
          "Not a valid NIT: check the number and its check digit (DIAN)";
      }
    } else if (!/^[A-Za-z0-9.\-/ ]{3,40}$/.test(reg)) {
      errors["organization.registration_number"] = "Not a valid registration number";
    }
  }
  if (has("organization.website") && !/^https?:\/\/\S+$/.test(fields["organization.website"]!)) {
    errors["organization.website"] = "Use a full URL, e.g. https://example.org";
  }
  if (has("stellar_treasury") && !/^C[A-Z2-7]{55}$/.test(fields.stellar_treasury!)) {
    errors.stellar_treasury = "Not a Stellar contract id (C...)";
  }
  if (fields.funds_origin === "other" && !has("funds_origin_detail")) {
    errors.funds_origin_detail = "Describe the origin of the funds";
  }
  if (fields.pep === "yes" && !has("pep_role")) {
    errors.pep_role = "Name the public office and its dates";
  }
  if (has("beneficial_owners")) {
    const owners = parseOwners(fields.beneficial_owners!);
    if (typeof owners === "string") errors.beneficial_owners = owners;
  }
  return errors;
}

export interface Owner {
  name: string;
  id: string;
  percent: number;
}

/**
 * "Lucía Martínez, 52123456, 60" per line (or separated by ";"). Returns the
 * owners, or why the list is not valid.
 */
export function parseOwners(text: string): Owner[] | string {
  const lines = text
    .split(/[\n;]/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return "Name at least one beneficial owner";
  const owners: Owner[] = [];
  for (const line of lines) {
    const parts = line.split(",").map((p) => p.trim());
    const percent = Number((parts[2] ?? "").replace("%", "").replace(",", "."));
    if (parts.length !== 3 || parts[0]!.length < 2 || !/^[A-Za-z0-9.-]{4,20}$/.test(parts[1]!)) {
      return `Write each owner as 'name, id number, percentage': "${line}"`;
    }
    if (!(percent > 0 && percent <= 100)) return `The percentage must be between 0 and 100: "${line}"`;
    owners.push({ name: parts[0]!, id: parts[1]!.replace(/[.-]/g, ""), percent });
  }
  if (owners.reduce((s, o) => s + o.percent, 0) > 100.0001) return "The percentages add up to more than 100";
  return owners;
}

/** Everyone a file names, with an id number when it has one: they are all screened. */
export function screenedPeople(fields: Record<string, string>): { name: string; id?: string }[] {
  const owners = parseOwners(fields.beneficial_owners ?? "");
  return [
    { name: [fields.first_name, fields.last_name].filter(Boolean).join(" "), id: fields.id_number },
    { name: fields["organization.name"] ?? "" },
    { name: fields["organization.director_name"] ?? "" },
    ...(fields["organization.shareholder_name"] ?? "").split(",").map((name) => ({ name })),
    ...(typeof owners === "string" ? [] : owners.map((o) => ({ name: o.name, id: o.id }))),
  ].filter((p) => p.name.trim() !== "" || p.id);
}

/**
 * Folds a name for comparison: no accents, lower case, single spaces.
 * "JUAN  PEREZ" and "Juan Pérez" are the same person to screening.
 */
export function foldName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Names that match the watchlist go to manual review with a warning.
 * Returns the watchlist entries that matched.
 */
export function screen(fields: Record<string, string>, watchlist: string[]): string[] {
  const names = new Set(
    screenedPeople(fields)
      .map((p) => foldName(p.name))
      .filter(Boolean),
  );
  return watchlist.filter((entry) => names.has(foldName(entry)));
}
