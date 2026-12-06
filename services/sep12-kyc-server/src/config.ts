import { backgroundProvider, type BackgroundProvider } from "./background.js";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";

import { BUNDLED_SNAPSHOT, SanctionsList } from "./sanctions.js";
import { parseDataKey } from "./vault.js";

/** Where attestations go: a deployed identity-registry, or nowhere (dry run). */
export interface SorobanConfig {
  rpcUrl: string;
  /** Contract id (C...) of the identity-registry instance. */
  registryId: string;
  /** Secret key (S...) of this verifier's account, accredited in the registry. */
  verifierSecret: string;
}

export interface Config {
  port: number;
  /** Domain that serves stellar.toml (SEP-1), e.g. `kyc.example.org`. */
  homeDomain: string;
  /** Domain of the SEP-10 endpoint; usually the same as `homeDomain`. */
  webAuthDomain: string;
  /** Public base URL of this server, used in stellar.toml. */
  publicUrl: string;
  networkPassphrase: string;
  /** SEP-10 signing key (S...). Its public key is `SIGNING_KEY` in stellar.toml. */
  signingSecret: string;
  jwtSecret: string;
  jwtTtlSecs: number;
  /**
   * Compliance officers, each with a bearer token of its own. The name that
   * goes into the sealed evidence comes from the token, never from the request.
   */
  officers: Officer[];
  /**
   * How many different officers must approve a file before it is attested.
   * Two by default (four eyes); a rejection or a revocation needs only one.
   */
  approvals: number;
  /**
   * Whether a low-risk person (KYC) is accepted without an officer. Anything
   * else (medium or high risk, and every organization) still needs
   * `approvals` officers. Off by default: every file goes to the officers.
   */
  autoApproveLowRisk: boolean;
  /**
   * Key of the HMAC that turns a person's id number into `subject_ref`. Only
   * this verifier can link the hash back to the person (cédulas are short
   * enough to brute-force a plain hash).
   */
  subjectKey: string;
  /** How long an attestation lasts before the subject must be verified again. */
  validityDays: number;
  dataDir: string;
  /** AES-256 key that encrypts customer records and uploads at rest. */
  dataKey: Buffer;
  /** Extra names that screening flags for manual review, e.g. an internal PEP list. */
  watchlist: string[];
  /** OFAC SDN and UN consolidated lists, from a dated snapshot (`SANCTIONS_FILE`). */
  sanctions: SanctionsList;
  /** Background checks by id number (background.ts); undefined with `BACKGROUND_CHECKS=off`. */
  background?: BackgroundProvider;
  soroban?: SorobanConfig;
  /** Optional folder of a built web app (apps/identity-web/dist) served at `/`. */
  webDir?: string;
  /** How often the access log's latest hash is anchored on chain (0 = never). */
  anchorEveryMinutes: number;
  /** Who runs this verifier, for the `[DOCUMENTATION]` table of stellar.toml (SEP-1). */
  org: { name: string; url?: string; description: string; email?: string };
}

export interface Officer {
  name: string;
  /** sha256 of the token, compared in constant time. */
  tokenHash: Buffer;
}

export const hashToken = (token: string): Buffer => createHash("sha256").update(token).digest();

/** `OFFICERS="Ana Gómez:token-a,Luis Pérez:token-b"`: a name and a token per officer. */
export function parseOfficers(spec: string): Officer[] {
  const officers = spec
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const i = entry.indexOf(":");
      const name = entry.slice(0, i).trim();
      const token = entry.slice(i + 1).trim();
      if (i < 1 || !name || token.length < 8) {
        throw new Error(`OFFICERS: "${name || entry}" needs a name and a token of 8 or more characters`);
      }
      return { name, tokenHash: hashToken(token) };
    });
  const names = new Set(officers.map((o) => o.name));
  if (names.size !== officers.length) throw new Error("OFFICERS: each officer needs a different name");
  const tokens = new Set(officers.map((o) => o.tokenHash.toString("hex")));
  if (tokens.size !== officers.length) throw new Error("OFFICERS: each officer needs a different token");
  return officers;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const homeDomain = env.HOME_DOMAIN ?? "localhost:8000";
  const officers = parseOfficers(required(env, "OFFICERS"));
  const approvals = Number(env.APPROVALS ?? 2);
  if (!Number.isInteger(approvals) || approvals < 1) throw new Error("APPROVALS must be 1 or more");
  if (approvals > officers.length) {
    throw new Error(`APPROVALS=${approvals} needs at least ${approvals} officers in OFFICERS`);
  }
  const signingSecret = required(env, "SIGNING_SECRET");
  Keypair.fromSecret(signingSecret); // fail fast on a malformed key
  const soroban =
    env.SOROBAN_RPC_URL && env.IDENTITY_REGISTRY_ID && env.VERIFIER_SECRET
      ? {
          rpcUrl: env.SOROBAN_RPC_URL,
          registryId: env.IDENTITY_REGISTRY_ID,
          verifierSecret: env.VERIFIER_SECRET,
        }
      : undefined;
  return {
    port: Number(env.PORT ?? 8000),
    homeDomain,
    webAuthDomain: env.WEB_AUTH_DOMAIN ?? homeDomain,
    publicUrl: env.PUBLIC_URL ?? `http://${homeDomain}`,
    networkPassphrase: env.NETWORK_PASSPHRASE ?? Networks.TESTNET,
    signingSecret,
    jwtSecret: required(env, "JWT_SECRET"),
    jwtTtlSecs: Number(env.JWT_TTL_SECS ?? 3600),
    officers,
    approvals,
    autoApproveLowRisk: env.AUTO_APPROVE_LOW_RISK === "1",
    subjectKey: required(env, "SUBJECT_HMAC_KEY"),
    validityDays: Number(env.ATTESTATION_VALIDITY_DAYS ?? 365),
    dataDir: env.DATA_DIR ?? "data",
    dataKey: parseDataKey(required(env, "DATA_KEY")),
    watchlist: (env.WATCHLIST ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    sanctions: SanctionsList.load(env.SANCTIONS_FILE || BUNDLED_SNAPSHOT),
    background: backgroundProvider(env),
    soroban,
    webDir: env.WEB_DIR || undefined,
    anchorEveryMinutes: Number(env.ANCHOR_EVERY_MINUTES ?? 15),
    org: {
      name: env.ORG_NAME || "Constancia (reference KYC/KYB verifier)",
      url: env.ORG_URL || undefined,
      description:
        env.ORG_DESCRIPTION ||
        "Verifies donors (KYC) and foundations (KYB) over SEP-10 and SEP-12, and attests the result in identity-registry without personal data",
      email: env.ORG_OFFICIAL_EMAIL || undefined,
    },
  };
}
