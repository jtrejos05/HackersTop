/**
 * SEP-10 web authentication: the customer proves it controls a Stellar
 * account by signing a challenge, and gets a JWT for SEP-12.
 *
 * Only the account's master key is accepted as signer, which covers the
 * accounts of donors and of a foundation's representatives (including
 * accounts not yet funded). Multisig thresholds (`verifyChallengeTxThreshold`
 * with Horizon) and contract accounts (SEP-45) are left out.
 *
 * A wallet can prove where it comes from with `client_domain`: the challenge
 * then also needs the SIGNING_KEY published in that domain's stellar.toml,
 * and the token carries the domain.
 */
import { Keypair, StrKey, WebAuth, type Transaction } from "@stellar/stellar-sdk";
import { Router, type NextFunction, type Request, type Response } from "express";
import jwt from "jsonwebtoken";

import type { Config } from "./config.js";
import { fetchPublicText } from "./public-fetch.js";

export interface Auth {
  account: string;
  memo?: string;
}

/** The SIGNING_KEY a domain publishes in its stellar.toml. */
export type SigningKeyOf = (domain: string) => Promise<string>;

/** The top-level SIGNING_KEY of a stellar.toml, if it is a valid account key. */
export function signingKeyIn(toml: string): string | undefined {
  const top = toml.split(/^\s*\[/m)[0]!;
  const key = /^\s*SIGNING_KEY\s*=\s*["']([A-Z2-7]{56})["']\s*(#.*)?$/m.exec(top)?.[1];
  return key && StrKey.isValidEd25519PublicKey(key) ? key : undefined;
}

/** Reads it over HTTPS from a public host only (public-fetch.ts). */
export const tomlSigningKey: SigningKeyOf = async (domain) => {
  const key = signingKeyIn(await fetchPublicText(`https://${domain}/.well-known/stellar.toml`));
  if (!key) throw new Error("no SIGNING_KEY");
  return key;
};

/** A public host name: no IP addresses, ports, localhost or paths. */
const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function clientDomainOf(tx: Transaction): string | undefined {
  for (const op of tx.operations) {
    if (op.type === "manageData" && op.name === "client_domain" && op.value) return Buffer.from(op.value).toString();
  }
  return undefined;
}

export function sep10Router(cfg: Config, signingKeyOf: SigningKeyOf = tomlSigningKey): Router {
  const server = Keypair.fromSecret(cfg.signingSecret);
  const r = Router();

  r.get("/auth", async (req, res) => {
    const account = String(req.query.account ?? "");
    const memo = req.query.memo === undefined ? undefined : String(req.query.memo);
    const homeDomain = String(req.query.home_domain ?? cfg.homeDomain);
    if (!StrKey.isValidEd25519PublicKey(account)) {
      res.status(400).json({ error: "account must be a Stellar account (G...)" });
      return;
    }
    if (memo !== undefined && !/^\d{1,20}$/.test(memo)) {
      res.status(400).json({ error: "memo must be an id memo (digits)" });
      return;
    }
    if (homeDomain !== cfg.homeDomain) {
      res.status(400).json({ error: `home_domain must be ${cfg.homeDomain}` });
      return;
    }
    const clientDomain = req.query.client_domain === undefined ? undefined : String(req.query.client_domain);
    let clientKey: string | undefined;
    if (clientDomain !== undefined) {
      if (!DOMAIN.test(clientDomain)) {
        res.status(400).json({ error: "client_domain must be a public domain name" });
        return;
      }
      try {
        clientKey = await signingKeyOf(clientDomain);
      } catch {
        res.status(400).json({ error: `Could not read a SIGNING_KEY from ${clientDomain}/.well-known/stellar.toml` });
        return;
      }
      if (clientKey === server.publicKey()) {
        res.status(400).json({ error: "client_domain must be the wallet's domain, not this server's" });
        return;
      }
    }
    const transaction = WebAuth.buildChallengeTx(
      server,
      account,
      cfg.homeDomain,
      300,
      cfg.networkPassphrase,
      cfg.webAuthDomain,
      memo ?? null,
      clientDomain ?? null,
      clientKey ?? null,
    );
    res.json({ transaction, network_passphrase: cfg.networkPassphrase });
  });

  r.post("/auth", (req, res) => {
    const transaction = String(req.body?.transaction ?? "");
    try {
      const { tx, clientAccountID, memo } = WebAuth.readChallengeTx(
        transaction,
        server.publicKey(),
        cfg.networkPassphrase,
        cfg.homeDomain,
        cfg.webAuthDomain,
      );
      // With a client_domain operation, this also requires that domain's signature.
      WebAuth.verifyChallengeTxSigners(
        transaction,
        server.publicKey(),
        cfg.networkPassphrase,
        [clientAccountID],
        cfg.homeDomain,
        cfg.webAuthDomain,
      );
      const token = jwt.sign(
        {
          iss: `${cfg.publicUrl}/auth`,
          sub: memo ? `${clientAccountID}:${memo}` : clientAccountID,
          jti: Buffer.from(tx.hash()).toString("hex"),
          ...(clientDomainOf(tx) ? { client_domain: clientDomainOf(tx) } : {}),
        },
        cfg.jwtSecret,
        { algorithm: "HS256", expiresIn: cfg.jwtTtlSecs },
      );
      res.json({ token });
    } catch (e) {
      res.status(400).json({ error: `Invalid challenge: ${(e as Error).message}` });
    }
  });

  return r;
}

/** Requires a SEP-10 JWT and puts the authenticated account in `res.locals.auth`. */
export function requireAuth(cfg: Config) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    try {
      const claims = jwt.verify(token, cfg.jwtSecret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
      const [account, memo] = String(claims.sub ?? "").split(":");
      if (!account || !StrKey.isValidEd25519PublicKey(account)) throw new Error("bad sub");
      res.locals.auth = { account, memo } satisfies Auth;
      next();
    } catch {
      res.status(403).json({ error: "A valid SEP-10 token is required" });
    }
  };
}
