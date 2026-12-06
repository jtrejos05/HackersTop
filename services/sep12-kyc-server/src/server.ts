import { docTypeOf } from "./background.js";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";

import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";

import { hashToken, type Config } from "./config.js";
import {
  AUTOMATIC,
  HttpError,
  approve,
  autoApprovable,
  autoApprove,
  notify,
  recompute,
  reject,
  revokeAll,
  view,
} from "./customers.js";
import { CONSENT_VERSION, CUSTOMER_TYPES, DEFAULT_TYPE, customerType } from "./fields.js";
import type { Registry } from "./registry.js";
import { requireAuth, sep10Router, type Auth, type SigningKeyOf } from "./sep10.js";
import type { Customer, Store } from "./store.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const REASON = /^[a-z0-9_]{1,32}$/;

export interface Deps {
  config: Config;
  store: Store;
  registry: Registry;
  /** How SEP-10 reads a client_domain's SIGNING_KEY; stellar.toml over HTTPS by default. */
  clientDomainKey?: SigningKeyOf;
}

function auth(res: Response): Auth {
  return res.locals.auth as Auth;
}

/** The customer `id` names, if it belongs to the authenticated account. */
function owned(store: Store, id: string, a: Auth): Customer {
  const c = store.get(id);
  if (!c || c.account !== a.account || c.memo !== a.memo) throw new HttpError(404, "Customer not found");
  return c;
}

/** SEP-12 lets clients repeat the account; it must be the authenticated one. */
function checkAccount(value: unknown, a: Auth): void {
  if (value !== undefined && value !== "" && value !== a.account) {
    throw new HttpError(403, "account does not match the SEP-10 token");
  }
}

/** What a submission can change: field values and file contents. */
function snapshot(c: Customer): string {
  const files = Object.entries(c.files).map(([k, f]) => [k, f.sha256]);
  return JSON.stringify([c.fields, files]);
}

/**
 * How the review queue names a file: a legal entity by its name (not personal
 * data under Ley 1581), a person only by initials, so the queue shows no
 * personal data. The full name is in the file, and opening it is logged.
 */
function displayName(c: Customer): string {
  const f = c.fields;
  if (f["organization.name"]) return f["organization.name"];
  const initials = [f.first_name, f.last_name]
    .join(" ")
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w[0]!.toUpperCase()}.`)
    .join(" ");
  return initials || `${c.account.slice(0, 4)}…`;
}

function typeOf(value: unknown): string {
  const t = value === undefined || value === "" ? DEFAULT_TYPE : String(value);
  if (!customerType(t)) {
    throw new HttpError(400, `Unknown type; use one of ${Object.keys(CUSTOMER_TYPES).join(", ")}`);
  }
  return t;
}

export function createApp({ config, store, registry, clientDomainKey }: Deps) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_BYTES, files: 8 },
  });
  const signed = requireAuth(config);

  // ---- SEP-1 ----

  app.get("/.well-known/stellar.toml", (_req, res) => {
    const q = (s: string) => JSON.stringify(s);
    const lines = [
      `VERSION = "2.7.0"`,
      `NETWORK_PASSPHRASE = ${q(config.networkPassphrase)}`,
      `SIGNING_KEY = ${q(Keypair.fromSecret(config.signingSecret).publicKey())}`,
      `WEB_AUTH_ENDPOINT = ${q(`${config.publicUrl}/auth`)}`,
      `KYC_SERVER = ${q(config.publicUrl)}`,
    ];
    if (config.soroban) {
      // The verifier account that signs attestations: readers can tie it to this domain.
      lines.push(`ACCOUNTS = [${q(Keypair.fromSecret(config.soroban.verifierSecret).publicKey())}]`);
      lines.push(`IDENTITY_REGISTRY = ${q(config.soroban.registryId)}`);
    }
    lines.push(
      "",
      "[DOCUMENTATION]",
      `ORG_NAME = ${q(config.org.name)}`,
      ...(config.org.url ? [`ORG_URL = ${q(config.org.url)}`] : []),
      `ORG_DESCRIPTION = ${q(config.org.description)}`,
      ...(config.org.email ? [`ORG_OFFICIAL_EMAIL = ${q(config.org.email)}`] : []),
    );
    res
      .type("text/plain")
      .set("Access-Control-Allow-Origin", "*")
      .send(`${lines.join("\n")}\n`);
  });

  // ---- SEP-10 ----

  app.use(sep10Router(config, clientDomainKey));

  // ---- SEP-12 ----

  app.get("/customer", signed, (req, res) => {
    const a = auth(res);
    checkAccount(req.query.account, a);
    if (req.query.id) {
      const c = owned(store, String(req.query.id), a);
      res.json(view(c, c.type));
      return;
    }
    const type = typeOf(req.query.type);
    res.json(view(store.find(a.account, a.memo, type), type));
  });

  /**
   * Who the verified customer is, for the donation certificate (art. 125-2
   * Estatuto Tributario asks for the donor's name and id). Only the account's
   * own accepted file, only to the account itself: its right of access under
   * Ley 1581. Not part of SEP-12.
   */
  app.get("/customer/certificate", signed, (_req, res) => {
    const a = auth(res);
    const c = store.ofAccount(a.account, a.memo).find((x) => x.status === "ACCEPTED");
    if (!c) throw new HttpError(404, "No accepted file for this account");
    const f = c.fields;
    const org = customerType(c.type)!.kind === "Kyb";
    res.set("Cache-Control", "no-store").json({
      kind: org ? "Kyb" : "Kyc",
      level: customerType(c.type)!.level,
      name: org ? f["organization.name"] : [f.first_name, f.last_name].join(" "),
      document: org
        ? { type: "nit", number: f["organization.registration_number"] }
        : { type: f.id_type, number: f.id_number },
      evidence_hash: c.attestations.find((x) => !x.revoked)?.evidenceHash,
    });
  });

  // One decision per file at a time: two approvals racing could attest twice.
  const deciding = new Set<string>();

  app.put("/customer", signed, upload.any(), async (req, res) => {
    const a = auth(res);
    const body = (req.body ?? {}) as Record<string, unknown>;
    checkAccount(body.account, a);
    let c: Customer;
    if (body.id) {
      c = owned(store, String(body.id), a);
    } else {
      const type = typeOf(body.type);
      c = store.find(a.account, a.memo, type) ?? store.create(a.account, a.memo, type);
    }
    const spec = customerType(c.type)!.fields;
    const submitted = snapshot(c);
    for (const [k, v] of Object.entries(body)) {
      if (spec[k] && spec[k].type !== "binary" && typeof v === "string") c.fields[k] = v.trim();
    }
    for (const f of (req.files as Express.Multer.File[] | undefined) ?? []) {
      if (spec[f.fieldname]?.type === "binary") {
        c.files[f.fieldname] = store.saveFile(f.buffer, f.mimetype);
      }
    }
    const before = c.status;
    if (before === "ACCEPTED") {
      if (snapshot(c) === submitted) {
        res.status(202).json({ id: c.id });
        return;
      }
      // The attestation vouches for the data that was reviewed. New data goes
      // back to review, and the chain must not keep saying "verified" meanwhile.
      await revokeAll(c, "updated", registry);
    }
    // Approvals were given to the data reviewed; new data starts a new review.
    if (snapshot(c) !== submitted) c.approvals = [];
    recompute(c, config);
    store.save(c);
    if (autoApprovable(c, config) && !deciding.has(c.id)) {
      deciding.add(c.id);
      try {
        if (await autoApprove(c, config, store, registry)) store.access.record(AUTOMATIC, "approve", c.id, c.status);
      } finally {
        deciding.delete(c.id);
      }
    }
    if (c.status !== before) await notify(c, config);
    res.status(202).json({ id: c.id });
  });

  app.put("/customer/callback", signed, (req, res) => {
    const a = auth(res);
    checkAccount(req.body?.account, a);
    const url = String(req.body?.url ?? "");
    if (!/^https:\/\/\S+$/.test(url)) throw new HttpError(400, "url must be an https URL");
    const targets = req.body?.id ? [owned(store, String(req.body.id), a)] : store.ofAccount(a.account, a.memo);
    if (targets.length === 0) throw new HttpError(404, "Customer not found");
    for (const c of targets) {
      c.callbackUrl = url;
      store.save(c);
    }
    res.status(200).json({});
  });

  /** Erases the customer's data and revokes its attestations ("erased"). */
  app.delete("/customer/:account", signed, async (req, res) => {
    const a = auth(res);
    if (req.params.account !== a.account) throw new HttpError(404, "Customer not found");
    const memo = req.body?.memo === undefined ? a.memo : String(req.body.memo);
    if (memo !== a.memo) throw new HttpError(404, "Customer not found");
    const customers = store.ofAccount(a.account, a.memo);
    if (customers.length === 0) throw new HttpError(404, "Customer not found");
    for (const c of customers) {
      await revokeAll(c, "erased", registry);
      store.erase(c);
      store.access.record("customer", "erased_by_customer", c.id);
    }
    res.status(200).json({});
  });

  // ---- Public ----

  /** Where an address stands on chain: is this donor, or this foundation, verified? */
  app.get("/identity/:address", async (req, res) => {
    const address = req.params.address;
    if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
      throw new HttpError(400, "Not a Stellar account or contract address");
    }
    const [kyc, kyb] = await Promise.all([registry.status(address, "Kyc"), registry.status(address, "Kyb")]);
    res.set("Access-Control-Allow-Origin", "*").json({ address, kyc, kyb });
  });

  // ---- Compliance officers ----

  // Each officer has a token; who decided is the token's owner, so nobody can
  // sign the evidence in someone else's name.
  const officer = (req: Request, res: Response, next: NextFunction) => {
    const auth = req.header("authorization") ?? "";
    const presented = auth.startsWith("Bearer ") ? hashToken(auth.slice(7)) : undefined;
    const who = presented && config.officers.find((o) => timingSafeEqual(o.tokenHash, presented));
    if (!who) {
      res.status(401).json({ error: "Officer token required" });
      return;
    }
    res.locals.officer = who.name;
    next();
  };

  /**
   * The review queue: enough to pick a file, not its personal data. Opening a
   * file (`GET /admin/customers/:id`) is what the access log records.
   */
  app.get("/admin/customers", officer, (req, res) => {
    const status = req.query.status ? String(req.query.status) : undefined;
    res.json(
      store
        .all()
        .filter((c) => !status || c.status === status)
        .map((c) => ({
          id: c.id,
          type: c.type,
          status: c.status,
          name: displayName(c),
          alerts: c.warnings.length,
          risk: c.risk?.level ?? "low",
          approvals: c.approvals ?? [],
          created_at: c.createdAt,
          updated_at: c.updatedAt,
        })),
    );
  });

  app.get("/admin/customers/:id", officer, (req, res) => {
    const c = store.get(String(req.params.id));
    if (!c) throw new HttpError(404, "Customer not found");
    store.access.record(res.locals.officer, "view", c.id);
    res.json({
      id: c.id,
      account: c.account,
      memo: c.memo,
      type: c.type,
      status: c.status,
      fields: c.fields,
      files: c.files,
      field_errors: c.fieldErrors,
      warnings: c.warnings,
      risk: c.risk ?? { level: "low", reasons: [] },
      consent: c.consent,
      background: c.background,
      approvals: c.approvals ?? [],
      attestations: c.attestations,
      created_at: c.createdAt,
      updated_at: c.updatedAt,
    });
  });

  /** Every access to a file and every decision on it, and whether the log's hash chain is intact. */
  app.get("/admin/customers/:id/access", officer, (req, res) => {
    const id = String(req.params.id);
    res.json({
      entries: store.access.forCustomer(id),
      chain_intact: store.access.verify() === -1,
      anchor: store.access.lastAnchor() ?? null,
    });
  });

  /**
   * Public: whether the access log still contains the hash the verifier
   * anchored on chain. Hashes and counts only, no customer data.
   */
  app.get("/access-log/anchor", async (_req, res) => {
    const onChain = (await registry.anchoredHead().catch(() => undefined)) ?? null;
    res.set("Access-Control-Allow-Origin", "*").json({
      entries: store.access.size,
      chain_intact: store.access.verify() === -1,
      last_anchor: store.access.lastAnchor() ?? null,
      on_chain: onChain,
      matches_chain: onChain === null ? null : store.access.contains(onChain),
    });
  });

  /** Who this token belongs to, and how many officers must approve a file. */
  app.get("/admin/me", officer, (_req, res) => {
    res.json({
      name: res.locals.officer,
      approvals_required: config.approvals,
      sanctions_lists: config.sanctions.sources.map(({ list, published, entries }) => ({ list, published, entries })),
      background_checks: config.background
        ? { provider: config.background.name, simulated: config.background.simulated }
        : null,
    });
  });

  const oneAtATime = (req: Request, res: Response, next: NextFunction) => {
    const id = String(req.params.id);
    if (deciding.has(id)) {
      res.status(409).json({ error: "Another decision on this file is in progress" });
      return;
    }
    deciding.add(id);
    res.on("close", () => deciding.delete(id));
    next();
  };

  app.get("/admin/customers/:id/files/:field", officer, (req, res) => {
    const c = store.get(String(req.params.id));
    const f = c?.files[String(req.params.field)];
    if (!f) throw new HttpError(404, "File not found");
    store.access.record(res.locals.officer, "view_file", c!.id, String(req.params.field));
    res.type(f.mimetype).set("Cache-Control", "no-store").send(store.readFile(f));
  });

  /**
   * Judicial and disciplinary records of the person, through the configured
   * provider (background.ts). Needs the customer's authorization; logged.
   */
  app.post("/admin/customers/:id/background-check", officer, oneAtATime, async (req, res) => {
    const c = store.get(String(req.params.id));
    if (!c) throw new HttpError(404, "Customer not found");
    const provider = config.background;
    if (!provider) throw new HttpError(409, "Background checks are off on this server");
    // Only the current authorization covers background checks; older ones did not mention them.
    if (c.consent?.version !== CONSENT_VERSION) {
      throw new HttpError(409, "The customer has not authorized background checks");
    }
    const type = docTypeOf(c.fields.id_type);
    const number = (c.fields.id_number ?? "").replace(/[.\s-]/g, "");
    if (!type || !number)
      throw new HttpError(409, "Only a Colombian cédula, a cédula de extranjería or a passport can be checked");
    const results = await provider.check(type, number);
    c.background = {
      at: new Date().toISOString(),
      by: res.locals.officer,
      provider: provider.name,
      simulated: provider.simulated,
      document: { type, number: c.fields.id_number! },
      results,
    };
    store.save(c);
    store.access.record(res.locals.officer, "background_check", c.id, provider.name);
    res.json(c.background);
  });

  app.post("/admin/customers/:id/decision", officer, oneAtATime, async (req, res) => {
    const c = store.get(String(req.params.id));
    if (!c) throw new HttpError(404, "Customer not found");
    const decision = String(req.body?.decision ?? "");
    if (decision === "ACCEPTED") {
      await approve(c, res.locals.officer, config, store, registry);
      store.access.record(res.locals.officer, "approve", c.id, c.status);
    } else if (decision === "REJECTED") {
      reject(c, res.locals.officer, String(req.body?.message ?? ""), store);
      store.access.record(res.locals.officer, "reject", c.id);
      // Nothing should be active by now; revoke anyway, so a rejected file
      // can never stay verified on chain.
      await revokeAll(c, "rejected", registry);
      store.save(c);
    } else {
      throw new HttpError(400, "decision must be ACCEPTED or REJECTED");
    }
    if (c.status !== "PROCESSING") await notify(c, config);
    res.json({
      id: c.id,
      status: c.status,
      approvals: c.approvals ?? [],
      approvals_required: config.approvals,
      attestations: c.attestations,
    });
  });

  app.post("/admin/customers/:id/revoke", officer, oneAtATime, async (req, res) => {
    const c = store.get(String(req.params.id));
    if (!c) throw new HttpError(404, "Customer not found");
    const reason = String(req.body?.reason ?? "");
    if (!REASON.test(reason)) throw new HttpError(400, "reason must match [a-z0-9_]{1,32}, e.g. fraud");
    await revokeAll(c, reason, registry);
    store.access.record(res.locals.officer, "revoke", c.id, reason);
    c.status = "REJECTED";
    c.message = "The verification was revoked";
    store.save(c);
    await notify(c, config);
    res.json({ id: c.id, status: c.status, attestations: c.attestations });
  });

  /** The sealed record behind `evidence_hash`, for auditors. */
  app.get("/admin/customers/:id/evidence", officer, (req, res) => {
    const c = store.get(String(req.params.id));
    if (!c?.evidence) throw new HttpError(404, "No evidence for this customer");
    store.access.record(res.locals.officer, "view_evidence", c.id);
    res.json({ record: c.evidence, attestations: c.attestations });
  });

  // ---- Web app (optional) ----

  if (config.webDir) {
    const root = resolve(config.webDir);
    // Assets have hashed names; index.html must be fetched again on every visit.
    const fresh = { "Cache-Control": "no-cache" };
    app.use(
      express.static(root, {
        setHeaders: (res, path) => path.endsWith(".html") && res.set(fresh),
      }),
    );
    app.get("/{*path}", (_req, res) => res.sendFile("index.html", { root, headers: fresh }));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
    } else if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
    } else {
      console.error(err);
      res.status(500).json({ error: "Internal error" });
    }
  });

  return app;
}
