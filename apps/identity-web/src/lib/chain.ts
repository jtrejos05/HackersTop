/**
 * Everything the app reads from or sends to Stellar testnet, straight to the
 * RPC: no backend in between, so what the page shows is what the ledger says.
 */
import { BASE_FEE, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";

import { Buffer } from "buffer";

import { NETWORK, PROJECT_SEED, REGISTRY, SOURCE_SEED, TREASURY } from "./config";
import { sha256, toHex } from "./nit";

const server = new rpc.Server(NETWORK.rpcUrl);

export type Kind = "Kyc" | "Kyb";
export type Status = "None" | "Verified" | "Expired" | "Revoked" | "VerifierRemoved";

export interface Standing {
  kind: Kind;
  status: Status;
  level?: number;
  verifier?: string;
  subjectRef?: string;
  evidenceHash?: string;
  issuedAt?: number;
  expiresAt?: number;
  revokedAt?: number;
}

export interface Policy {
  registry: string;
  minLevel: number;
  payees: boolean;
}

async function read<T>(contractId: string, method: string, args?: Record<string, unknown>): Promise<T> {
  return (await server.queryContract<T>(contractId, method, args, NETWORK.passphrase)).result;
}

const kindArg = (kind: Kind) => ({ tag: kind, values: undefined });
const hex = (b: unknown) => (b instanceof Uint8Array ? toHex(b) : undefined);
const num = (n: unknown) => (n === undefined || n === null ? undefined : Number(n));

export async function standing(subject: string, kind: Kind, registry = REGISTRY): Promise<Standing> {
  const args = { subject, kind: kindArg(kind) };
  const [status, a] = await Promise.all([
    read<{ tag: Status }>(registry, "status", args),
    read<Record<string, unknown> | undefined>(registry, "attestation", args),
  ]);
  const s: Standing = { kind, status: status.tag };
  if (a) {
    s.level = num(a.level);
    s.verifier = String(a.verifier);
    s.subjectRef = hex(a.subject_ref);
    s.evidenceHash = hex(a.evidence_hash);
    s.issuedAt = num(a.issued_at);
    s.expiresAt = num(a.expires_at);
    s.revokedAt = num(a.revoked_at) || undefined;
  }
  return s;
}

/** The KYC and KYB standing of an address. */
export async function identityOf(address: string, registry = REGISTRY) {
  const [kyc, kyb] = await Promise.all([standing(address, "Kyc", registry), standing(address, "Kyb", registry)]);
  return { kyc, kyb };
}

/** A treasury's compliance policy; `undefined` when anyone may fund, `null` when the address is not a treasury. */
export async function policyOf(treasury: string): Promise<Policy | undefined | null> {
  try {
    const c = await read<{ registry: string; min_level: number; payees?: boolean } | undefined>(treasury, "compliance");
    return c ? { registry: c.registry, minLevel: Number(c.min_level), payees: Boolean(c.payees) } : undefined;
  } catch {
    return null;
  }
}

/** The admins of a budget-treasury (`members()` with role Admin). */
export async function treasuryAdmins(treasury: string): Promise<string[]> {
  const m = await read<Map<string, { tag: string }> | [string, { tag: string }][]>(treasury, "members");
  const pairs = m instanceof Map ? [...m.entries()] : m;
  return pairs.filter(([, role]) => role?.tag === "Admin").map(([a]) => String(a));
}

/** The home_domain an account sets on chain (SEP-1), if any. */
export async function homeDomainOf(account: string): Promise<string | undefined> {
  const res = await fetch(`${NETWORK.horizonUrl}/accounts/${account}`);
  if (!res.ok) return undefined;
  return ((await res.json()) as { home_domain?: string }).home_domain || undefined;
}

async function projectArgs() {
  return { project: await sha256(PROJECT_SEED), source: await sha256(SOURCE_SEED) };
}

/** XLM the demo project has received from donations, in stroops. */
export async function projectFunds(): Promise<bigint> {
  const { project, source } = await projectArgs();
  return BigInt(await read<bigint>(TREASURY, "funds", { project, source }));
}

export async function xlmBalance(account: string): Promise<number | undefined> {
  const res = await fetch(`${NETWORK.horizonUrl}/accounts/${account}`);
  if (!res.ok) return undefined;
  const body = (await res.json()) as { balances: { asset_type: string; balance: string }[] };
  return Number(body.balances.find((b) => b.asset_type === "native")?.balance ?? 0);
}

export async function friendbot(account: string): Promise<void> {
  const res = await fetch(`${NETWORK.friendbotUrl}/?addr=${account}`);
  if (!res.ok && (await xlmBalance(account)) === undefined) {
    throw new Error("Friendbot no respondió. Intenta de nuevo en unos segundos.");
  }
}

/** A contract refusal, with the error code of the contract. */
export class ContractError extends Error {
  constructor(readonly code: number) {
    super(`Error(Contract, #${code})`);
  }
}

export type Progress = "simulating" | "signing" | "sending" | "confirming";

/** Donates `xlm` from `donor` to the demo project; resolves to the transaction hash. */
export async function donate(donor: Keypair, xlm: number, onProgress?: (p: Progress) => void): Promise<string> {
  const { project, source } = await projectArgs();
  const account = await server.getAccount(donor.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: NETWORK.passphrase })
    .addOperation(
      new Contract(TREASURY).call(
        "fund",
        nativeToScVal(donor.publicKey(), { type: "address" }),
        xdr.ScVal.scvBytes(Buffer.from(project)),
        xdr.ScVal.scvBytes(Buffer.from(source)),
        nativeToScVal(BigInt(Math.round(xlm * 1e7)), { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();
  onProgress?.("simulating");
  let prepared;
  try {
    prepared = await server.prepareTransaction(tx);
  } catch (e) {
    const code = String(e).match(/Error\(Contract, #(\d+)\)/);
    if (code) throw new ContractError(Number(code[1]));
    throw e;
  }
  onProgress?.("signing");
  prepared.sign(donor);
  onProgress?.("sending");
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("La red rechazó la transacción.");
  onProgress?.("confirming");
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`La transacción no se confirmó (${sent.hash.slice(0, 10)}…).`);
  }
  return sent.hash;
}

export function isAddress(s: string): boolean {
  return /^[GC][A-Z2-7]{55}$/.test(s.trim());
}
