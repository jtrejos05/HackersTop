/**
 * Customer types this server offers through SEP-12, and the SEP-9 fields each
 * one needs. A type fixes what is verified (KYC or KYB) and at which level,
 * which is what ends up in the on-chain attestation.
 */

export type Kind = "Kyc" | "Kyb";

export interface FieldSpec {
  type: "string" | "date" | "binary" | "number";
  description: string;
  choices?: string[];
  optional?: boolean;
}

export interface CustomerType {
  kind: Kind;
  /** 1 = basic, 2 = enhanced (see packages/common/src/identity.rs). */
  level: number;
  description: string;
  fields: Record<string, FieldSpec>;
}

const person: Record<string, FieldSpec> = {
  first_name: { type: "string", description: "Given or first name" },
  last_name: { type: "string", description: "Family or last name" },
  email_address: { type: "string", description: "Email address" },
  birth_date: { type: "date", description: "Date of birth (YYYY-MM-DD); donors must be adults" },
  address_country_code: {
    type: "string",
    description: "Country of residence, ISO 3166-1 alpha-3 (e.g. COL)",
  },
  id_type: {
    type: "string",
    description: "Type of identity document",
    choices: ["cedula_ciudadania", "cedula_extranjeria", "passport", "national_id"],
  },
  id_number: { type: "string", description: "Identity document number" },
  id_country_code: {
    type: "string",
    description: "Country that issued the document, ISO 3166-1 alpha-3",
  },
};

const personEnhanced: Record<string, FieldSpec> = {
  ...person,
  photo_id_front: { type: "binary", description: "Image of the front of the identity document" },
  photo_id_back: { type: "binary", description: "Image of the back of the identity document" },
  photo_proof_residence: {
    type: "binary",
    description: "Utility bill or bank statement with the residence address",
    optional: true,
  },
};

const organization: Record<string, FieldSpec> = {
  "organization.name": { type: "string", description: "Full legal name of the organization" },
  "organization.registration_number": {
    type: "string",
    description: "Registration number; in Colombia the NIT with its check digit (e.g. 900123456-7)",
  },
  "organization.address_country_code": {
    type: "string",
    description: "Country of registration, ISO 3166-1 alpha-3 (e.g. COL)",
  },
  "organization.registered_address": { type: "string", description: "Registered address" },
  "organization.email": { type: "string", description: "Organization contact email" },
  "organization.website": { type: "string", description: "Organization website", optional: true },
  stellar_treasury: {
    type: "string",
    description:
      "Contract id (C...) of the organization's budget-treasury. The authenticated account must be one of its admins; the treasury is attested too, so donors can check it",
    optional: true,
  },
};

const organizationEnhanced: Record<string, FieldSpec> = {
  ...organization,
  "organization.director_name": { type: "string", description: "Legal representative" },
  "organization.shareholder_name": {
    type: "string",
    description: "Beneficial owners or board members, comma separated",
  },
  "organization.photo_incorporation_doc": {
    type: "binary",
    description:
      "Certificate of incorporation; in Colombia the certificado de existencia y representación legal, less than 30 days old",
  },
  "organization.photo_proof_address": {
    type: "binary",
    description: "Proof of the registered address",
    optional: true,
  },
};

export const CUSTOMER_TYPES: Record<string, CustomerType> = {
  donor: {
    kind: "Kyc",
    level: 1,
    description: "Individual donor, basic KYC",
    fields: person,
  },
  "donor-enhanced": {
    kind: "Kyc",
    level: 2,
    description: "Individual donor, KYC with identity document",
    fields: personEnhanced,
  },
  organization: {
    kind: "Kyb",
    level: 1,
    description: "Foundation, NGO or corporate donor, basic KYB",
    fields: organization,
  },
  "organization-enhanced": {
    kind: "Kyb",
    level: 2,
    description: "Foundation, NGO or corporate donor, KYB with legal representative and beneficial owners",
    fields: organizationEnhanced,
  },
};

export const DEFAULT_TYPE = "donor";

export function customerType(name: string | undefined): CustomerType | undefined {
  return CUSTOMER_TYPES[name ?? DEFAULT_TYPE];
}
