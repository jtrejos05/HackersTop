/**
 * SEP-10 web authentication: the customer proves it controls a Stellar
 * account by signing a challenge, and gets a JWT for SEP-12.
 *
 * Only the account's master key is accepted as signer, which covers the
 * accounts of donors and of a foundation's representatives (including
 * accounts not yet funded). Multisig thresholds (`verifyChallengeTxThreshold`
 * with Horizon) and contract accounts (SEP-45) are left out.
 */
import { Keypair, StrKey, WebAuth } from "@stellar/stellar-sdk";
import { Router, type NextFunction, type Request, type Response } from "express";
import jwt from "jsonwebtoken";

import type { Config } from "./config.js";

export interface Auth {
  account: string;
  memo?: string;
}

export function sep10Router(cfg: Config): Router {
  const server = Keypair.fromSecret(cfg.signingSecret);
  const r = Router();

  r.get("/auth", (req, res) => {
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
    const transaction = WebAuth.buildChallengeTx(
      server,
      account,
      cfg.homeDomain,
      300,
      cfg.networkPassphrase,
      cfg.webAuthDomain,
      memo ?? null,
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
