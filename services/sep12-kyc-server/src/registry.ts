/**
 * The on-chain side: identity-registry (attest, revoke, status) and
 * budget-treasury (who administers a treasury).
 */
import {
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import type { SorobanConfig } from "./config.js";
import type { Kind } from "./fields.js";

export interface Claim {
  kind: Kind;
  level: number;
  /** Hex SHA-256 / HMAC-SHA256. */
  subjectRef: string;
  /** Hex SHA-256. */
  evidenceHash: string;
  /** Unix seconds. */
  expiresAt: number;
}

/** `IdentityStatus` of the contract. */
export type IdentityStatus = "None" | "Verified" | "Expired" | "Revoked" | "VerifierRemoved";

export interface Registry {
  /** Sends `attest`; returns the transaction hash, if any. */
  attest(subject: string, claim: Claim): Promise<string | undefined>;
  revoke(subject: string, kind: Kind, reason: string): Promise<string | undefined>;
  status(subject: string, kind: Kind): Promise<IdentityStatus>;
  /** Whether `account` is an admin of the budget-treasury `treasury`. */
  isTreasuryAdmin(treasury: string, account: string): Promise<boolean>;
}

// ---- Encoding of contract types (contracts/identity-registry/src/types.rs) ----

/** A unit enum variant is a vector holding its name. */
export function kindToScVal(kind: Kind): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind)]);
}

/** A struct is a map keyed by field name, in lexicographic order. */
export function claimToScVal(c: Claim): xdr.ScVal {
  const fields: [string, xdr.ScVal][] = [
    ["evidence_hash", xdr.ScVal.scvBytes(hex32(c.evidenceHash))],
    ["expires_at", nativeToScVal(BigInt(c.expiresAt), { type: "u64" })],
    ["kind", kindToScVal(c.kind)],
    ["level", nativeToScVal(c.level, { type: "u32" })],
    ["subject_ref", xdr.ScVal.scvBytes(hex32(c.subjectRef))],
  ];
  return xdr.ScVal.scvMap(
    fields.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })),
  );
}

function hex32(h: string): Buffer {
  const b = Buffer.from(h, "hex");
  if (b.length !== 32) throw new Error("Expected 32 bytes of hex");
  return b;
}

/** First element of a decoded enum (`["Verified"]`), or undefined for `None`. */
function variant(native: unknown): string | undefined {
  return Array.isArray(native) ? String(native[0]) : undefined;
}

// ---- Soroban ----

export class SorobanRegistry implements Registry {
  private readonly server: rpc.Server;
  private readonly keypair: Keypair;
  private readonly registry: Contract;

  constructor(
    cfg: SorobanConfig,
    private readonly networkPassphrase: string,
  ) {
    this.server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
    this.keypair = Keypair.fromSecret(cfg.verifierSecret);
    this.registry = new Contract(cfg.registryId);
  }

  private async build(contract: Contract, method: string, args: xdr.ScVal[]) {
    const account = await this.server.getAccount(this.keypair.publicKey());
    return new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(60)
      .build();
  }

  private async read(contract: Contract, method: string, args: xdr.ScVal[]): Promise<unknown> {
    const sim = await this.server.simulateTransaction(await this.build(contract, method, args));
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      throw new Error(`Simulation of ${method} failed: ${"error" in sim ? sim.error : "no result"}`);
    }
    return scValToNative(sim.result.retval);
  }

  private async send(method: string, args: xdr.ScVal[]): Promise<string> {
    const prepared = await this.server.prepareTransaction(
      await this.build(this.registry, method, args),
    );
    prepared.sign(this.keypair);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") {
      throw new Error(`${method} was refused: ${sent.errorResult?.toXDR("base64")}`);
    }
    for (let i = 0; i < 30; i++) {
      const res = await this.server.getTransaction(sent.hash);
      if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
      if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`${method} failed on chain (tx ${sent.hash})`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`${method} not confirmed in time (tx ${sent.hash})`);
  }

  attest(subject: string, claim: Claim): Promise<string> {
    return this.send("attest", [
      nativeToScVal(this.keypair.publicKey(), { type: "address" }),
      nativeToScVal(subject, { type: "address" }),
      claimToScVal(claim),
    ]);
  }

  revoke(subject: string, kind: Kind, reason: string): Promise<string> {
    return this.send("revoke", [
      nativeToScVal(this.keypair.publicKey(), { type: "address" }),
      nativeToScVal(subject, { type: "address" }),
      kindToScVal(kind),
      xdr.ScVal.scvSymbol(reason),
    ]);
  }

  async status(subject: string, kind: Kind): Promise<IdentityStatus> {
    const native = await this.read(this.registry, "status", [
      nativeToScVal(subject, { type: "address" }),
      kindToScVal(kind),
    ]);
    return (variant(native) ?? "None") as IdentityStatus;
  }

  async isTreasuryAdmin(treasury: string, account: string): Promise<boolean> {
    const native = await this.read(new Contract(treasury), "role", [
      nativeToScVal(account, { type: "address" }),
    ]);
    return variant(native) === "Admin";
  }
}

// ---- Dry run ----

/**
 * Keeps attestations in memory instead of sending them, for local runs and
 * tests. Treasury admins are whatever `treasuryAdmins` says.
 */
export class DryRunRegistry implements Registry {
  readonly attested = new Map<string, Claim & { revoked?: string }>();
  readonly calls: string[] = [];

  constructor(readonly treasuryAdmins: Record<string, string[]> = {}) {}

  private key(subject: string, kind: Kind) {
    return `${subject}/${kind}`;
  }

  async attest(subject: string, claim: Claim): Promise<undefined> {
    claimToScVal(claim); // same validation as the real encoding
    this.attested.set(this.key(subject, claim.kind), { ...claim });
    this.calls.push(`attest ${subject} ${claim.kind} ${claim.level}`);
    return undefined;
  }

  async revoke(subject: string, kind: Kind, reason: string): Promise<undefined> {
    const a = this.attested.get(this.key(subject, kind));
    if (a) a.revoked = reason;
    this.calls.push(`revoke ${subject} ${kind} ${reason}`);
    return undefined;
  }

  async status(subject: string, kind: Kind): Promise<IdentityStatus> {
    const a = this.attested.get(this.key(subject, kind));
    if (!a) return "None";
    if (a.revoked) return "Revoked";
    return a.expiresAt * 1000 > Date.now() ? "Verified" : "Expired";
  }

  async isTreasuryAdmin(treasury: string, account: string): Promise<boolean> {
    return (this.treasuryAdmins[treasury] ?? []).includes(account);
  }
}
