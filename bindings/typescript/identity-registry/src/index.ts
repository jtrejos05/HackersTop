import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * What a verifier asserts about a subject once its SEP-12 review is
 * `ACCEPTED`.
 */
export interface Claim {
  /**
 * SHA-256 of the verifier's record of the review (fields, document
 * hashes, decision, salt), which it shows auditors on request.
 */
evidence_hash: Buffer;
  /**
 * Ledger timestamp after which the attestation is no longer valid.
 */
expires_at: u64;
  kind: IdentityKind;
  level: u32;
  /**
 * Hash that ties the subject to its real-world identifier without
 * revealing it. KYB: `sha256("kyb:<country>:<registration number>")`,
 * public on purpose so anyone can check a foundation's tax id. KYC:
 * `hmac-sha256(verifier key, "kyc:<country>:<id type>:<id number>")`,
 * which only the verifier can link back to a person.
 */
subject_ref: Buffer;
}

/**
 * Error codes are part of the public interface: never renumber them.
 */
export const Errors = {
  /**
   * The caller is not an admin, or not an accredited verifier.
   */
  1: {message:"Unauthorized"},
  /**
   * An admin cannot approve their own proposal.
   */
  2: {message:"SelfApproval"},
  3: {message:"NotFound"},
  /**
   * The proposal was already decided, or the attestation already revoked.
   */
  4: {message:"InvalidState"},
  /**
   * The council would have fewer than two admins, so no proposal could
   * pass again. Also raised at construction.
   */
  5: {message:"QuorumLost"},
  /**
   * Admins live in instance storage, so their number is capped.
   */
  6: {message:"TooManyAdmins"},
  /**
   * Verifiers live in instance storage, so their number is capped.
   */
  7: {message:"TooManyVerifiers"},
  /**
   * The verifier is not accredited for this kind of identity.
   */
  8: {message:"KindNotAccredited"},
  /**
   * Level outside `1..=max_level` of the verifier (or of the standard).
   */
  9: {message:"InvalidLevel"},
  /**
   * Expiry in the past, or further than `MAX_VALIDITY_SECS` ahead.
   */
  10: {message:"InvalidExpiry"},
  /**
   * `subject_ref` and `evidence_hash` must not be zero.
   */
  11: {message:"EvidenceRequired"},
  /**
   * A verifier cannot attest its own address.
   */
  12: {message:"SelfAttestation"},
  /**
   * An accreditation must allow at least one kind.
   */
  13: {message:"InvalidAccreditation"},
  /**
   * The council revoked this subject for this kind: only the council can
   * allow a new attestation (`Unblock`).
   */
  14: {message:"BlockedByCouncil"},
  /**
   * Another verifier revoked this subject's attestation, and it has not
   * expired: only that verifier attests it again, unless the council takes
   * the case over (`Revoke`, then `Unblock`).
   */
  15: {message:"RevokedByAnotherVerifier"}
}

/**
 * Every change to the council or to the verifiers goes through a proposal
 * that a second admin approves.
 */
export type Action = {tag: "AccreditVerifier", values: readonly [VerifierChange]} | {tag: "RemoveVerifier", values: readonly [string]} | {tag: "AddAdmin", values: readonly [string]} | {tag: "RemoveAdmin", values: readonly [string]} | {tag: "Revoke", values: readonly [AttestationKey]} | {tag: "Unblock", values: readonly [AttestationKey]} | {tag: "Upgrade", values: readonly [Buffer]};


export interface Proposal {
  action: Action;
  created_at: u64;
  decided_at: u64;
  decided_by: Option<string>;
  id: u64;
  proposer: string;
  status: ProposalStatus;
}


/**
 * The current attestation of one subject for one kind.
 */
export interface Attestation {
  evidence_hash: Buffer;
  expires_at: u64;
  issued_at: u64;
  kind: IdentityKind;
  level: u32;
  /**
 * 0 while active; otherwise when it was revoked.
 */
revoked_at: u64;
  /**
 * The council revoked it (and blocked the subject), rather than its own
 * verifier.
 */
revoked_by_council: boolean;
  subject_ref: Buffer;
  verifier: string;
}


/**
 * What an accredited verifier may attest.
 */
export interface Accreditation {
  /**
 * Domain whose `stellar.toml` (SEP-1) lists its `KYC_SERVER` (SEP-12)
 * and `WEB_AUTH_ENDPOINT` (SEP-10), e.g. `kyc.example.org`.
 */
home_domain: string;
  /**
 * May verify organisations.
 */
kyb: boolean;
  /**
 * May verify natural persons.
 */
kyc: boolean;
  /**
 * Highest level it may attest (`LEVEL_BASIC` or `LEVEL_ENHANCED`).
 */
max_level: u32;
}


export interface AttestationKey {
  kind: IdentityKind;
  subject: string;
}

/**
 * Where a subject stands, roughly the SEP-12 `status` as seen on the ledger.
 */
export type IdentityStatus = {tag: "None", values: void} | {tag: "Verified", values: void} | {tag: "Expired", values: void} | {tag: "Revoked", values: void} | {tag: "VerifierRemoved", values: void};

export type ProposalStatus = {tag: "Pending", values: void} | {tag: "Executed", values: void} | {tag: "Rejected", values: void};


export interface VerifierChange {
  accreditation: Accreditation;
  verifier: string;
}












/**
 * What an attestation vouches for.
 */
export type IdentityKind = {tag: "Kyc", values: void} | {tag: "Kyb", values: void};

export interface Client {
  /**
   * Construct and simulate a admins transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  admins: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a attest transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Records that `verifier` accepted `subject` after its SEP-12 review.
   * Replaces any earlier attestation of the same kind (renewal or a new
   * level). Only an accredited verifier may attest, within its kinds and
   * level, and never its own address. An attestation its verifier revoked
   * can only be replaced by that verifier until it would have expired
   * (`RevokedByAnotherVerifier`), and one the council revoked not at all
   * until the council unblocks the subject (`BlockedByCouncil`).
   */
  attest: ({verifier, subject, claim}: {verifier: string, subject: string, claim: Claim}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a reject transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Rejects a pending proposal. Any admin may reject; the proposer may
   * withdraw their own.
   */
  reject: ({admin, id}: {admin: string, id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a revoke transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revokes an attestation this verifier issued, with a short reason code
   * (`fraud`, `sanctions`, `docs_exp`, `erased`, ...). The council can
   * revoke any attestation through a `Revoke` proposal.
   */
  revoke: ({verifier, subject, kind, reason}: {verifier: string, subject: string, kind: IdentityKind, reason: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a status transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Where `subject` stands for `kind`.
   */
  status: ({subject, kind}: {subject: string, kind: IdentityKind}, options?: MethodOptions) => Promise<AssembledTransaction<IdentityStatus>>

  /**
   * Construct and simulate a approve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Approves and executes a proposal. The approver is an admin other than
   * the proposer.
   */
  approve: ({approver, id}: {approver: string, id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Opens a proposal. Only admins propose; every action is validated here
   * and again when approved.
   */
  propose: ({proposer, action}: {proposer: string, action: Action}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a proposal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  proposal: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Proposal>>>

  /**
   * Construct and simulate a verifier transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  verifier: ({verifier}: {verifier: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Accreditation>>>

  /**
   * Construct and simulate a verifiers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  verifiers: (options?: MethodOptions) => Promise<AssembledTransaction<Map<string, Accreditation>>>

  /**
   * Construct and simulate a is_blocked transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Whether the council blocks new attestations of `subject` for `kind`.
   */
  is_blocked: ({subject, kind}: {subject: string, kind: IdentityKind}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a attestation transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The latest attestation of `subject` for `kind`, valid or not.
   */
  attestation: ({subject, kind}: {subject: string, kind: IdentityKind}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Attestation>>>

  /**
   * Construct and simulate a is_verified transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * True when `subject` holds a valid attestation of `kind` at
   * `min_level` or above (capped at its verifier's current `max_level`).
   * This is what treasuries call before accepting funds, and what a
   * donor's wallet calls before donating. A yes keeps the attestation on
   * the ledger until it expires.
   */
  is_verified: ({subject, kind, min_level}: {subject: string, kind: IdentityKind, min_level: u32}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admins}: {admins: Array<string>},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({admins}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAE1XaGF0IGEgdmVyaWZpZXIgYXNzZXJ0cyBhYm91dCBhIHN1YmplY3Qgb25jZSBpdHMgU0VQLTEyIHJldmlldyBpcwpgQUNDRVBURURgLgAAAAAAAAAAAAAFQ2xhaW0AAAAAAAAFAAAAfVNIQS0yNTYgb2YgdGhlIHZlcmlmaWVyJ3MgcmVjb3JkIG9mIHRoZSByZXZpZXcgKGZpZWxkcywgZG9jdW1lbnQKaGFzaGVzLCBkZWNpc2lvbiwgc2FsdCksIHdoaWNoIGl0IHNob3dzIGF1ZGl0b3JzIG9uIHJlcXVlc3QuAAAAAAAADWV2aWRlbmNlX2hhc2gAAAAAAAPuAAAAIAAAAEBMZWRnZXIgdGltZXN0YW1wIGFmdGVyIHdoaWNoIHRoZSBhdHRlc3RhdGlvbiBpcyBubyBsb25nZXIgdmFsaWQuAAAACmV4cGlyZXNfYXQAAAAAAAYAAAAAAAAABGtpbmQAAAfQAAAADElkZW50aXR5S2luZAAAAAAAAAAFbGV2ZWwAAAAAAAAEAAABPEhhc2ggdGhhdCB0aWVzIHRoZSBzdWJqZWN0IHRvIGl0cyByZWFsLXdvcmxkIGlkZW50aWZpZXIgd2l0aG91dApyZXZlYWxpbmcgaXQuIEtZQjogYHNoYTI1Nigia3liOjxjb3VudHJ5Pjo8cmVnaXN0cmF0aW9uIG51bWJlcj4iKWAsCnB1YmxpYyBvbiBwdXJwb3NlIHNvIGFueW9uZSBjYW4gY2hlY2sgYSBmb3VuZGF0aW9uJ3MgdGF4IGlkLiBLWUM6CmBobWFjLXNoYTI1Nih2ZXJpZmllciBrZXksICJreWM6PGNvdW50cnk+OjxpZCB0eXBlPjo8aWQgbnVtYmVyPiIpYCwKd2hpY2ggb25seSB0aGUgdmVyaWZpZXIgY2FuIGxpbmsgYmFjayB0byBhIHBlcnNvbi4AAAALc3ViamVjdF9yZWYAAAAD7gAAACA=",
        "AAAABAAAAEJFcnJvciBjb2RlcyBhcmUgcGFydCBvZiB0aGUgcHVibGljIGludGVyZmFjZTogbmV2ZXIgcmVudW1iZXIgdGhlbS4AAAAAAAAAAAAFRXJyb3IAAAAAAAAPAAAAOlRoZSBjYWxsZXIgaXMgbm90IGFuIGFkbWluLCBvciBub3QgYW4gYWNjcmVkaXRlZCB2ZXJpZmllci4AAAAAAAxVbmF1dGhvcml6ZWQAAAABAAAAK0FuIGFkbWluIGNhbm5vdCBhcHByb3ZlIHRoZWlyIG93biBwcm9wb3NhbC4AAAAADFNlbGZBcHByb3ZhbAAAAAIAAAAAAAAACE5vdEZvdW5kAAAAAwAAAEVUaGUgcHJvcG9zYWwgd2FzIGFscmVhZHkgZGVjaWRlZCwgb3IgdGhlIGF0dGVzdGF0aW9uIGFscmVhZHkgcmV2b2tlZC4AAAAAAAAMSW52YWxpZFN0YXRlAAAABAAAAGtUaGUgY291bmNpbCB3b3VsZCBoYXZlIGZld2VyIHRoYW4gdHdvIGFkbWlucywgc28gbm8gcHJvcG9zYWwgY291bGQKcGFzcyBhZ2Fpbi4gQWxzbyByYWlzZWQgYXQgY29uc3RydWN0aW9uLgAAAAAKUXVvcnVtTG9zdAAAAAAABQAAADtBZG1pbnMgbGl2ZSBpbiBpbnN0YW5jZSBzdG9yYWdlLCBzbyB0aGVpciBudW1iZXIgaXMgY2FwcGVkLgAAAAANVG9vTWFueUFkbWlucwAAAAAAAAYAAAA+VmVyaWZpZXJzIGxpdmUgaW4gaW5zdGFuY2Ugc3RvcmFnZSwgc28gdGhlaXIgbnVtYmVyIGlzIGNhcHBlZC4AAAAAABBUb29NYW55VmVyaWZpZXJzAAAABwAAADlUaGUgdmVyaWZpZXIgaXMgbm90IGFjY3JlZGl0ZWQgZm9yIHRoaXMga2luZCBvZiBpZGVudGl0eS4AAAAAAAARS2luZE5vdEFjY3JlZGl0ZWQAAAAAAAAIAAAAQ0xldmVsIG91dHNpZGUgYDEuLj1tYXhfbGV2ZWxgIG9mIHRoZSB2ZXJpZmllciAob3Igb2YgdGhlIHN0YW5kYXJkKS4AAAAADEludmFsaWRMZXZlbAAAAAkAAAA+RXhwaXJ5IGluIHRoZSBwYXN0LCBvciBmdXJ0aGVyIHRoYW4gYE1BWF9WQUxJRElUWV9TRUNTYCBhaGVhZC4AAAAAAA1JbnZhbGlkRXhwaXJ5AAAAAAAACgAAADNgc3ViamVjdF9yZWZgIGFuZCBgZXZpZGVuY2VfaGFzaGAgbXVzdCBub3QgYmUgemVyby4AAAAAEEV2aWRlbmNlUmVxdWlyZWQAAAALAAAAKUEgdmVyaWZpZXIgY2Fubm90IGF0dGVzdCBpdHMgb3duIGFkZHJlc3MuAAAAAAAAD1NlbGZBdHRlc3RhdGlvbgAAAAAMAAAALkFuIGFjY3JlZGl0YXRpb24gbXVzdCBhbGxvdyBhdCBsZWFzdCBvbmUga2luZC4AAAAAABRJbnZhbGlkQWNjcmVkaXRhdGlvbgAAAA0AAABpVGhlIGNvdW5jaWwgcmV2b2tlZCB0aGlzIHN1YmplY3QgZm9yIHRoaXMga2luZDogb25seSB0aGUgY291bmNpbCBjYW4KYWxsb3cgYSBuZXcgYXR0ZXN0YXRpb24gKGBVbmJsb2NrYCkuAAAAAAAAEEJsb2NrZWRCeUNvdW5jaWwAAAAOAAAAtEFub3RoZXIgdmVyaWZpZXIgcmV2b2tlZCB0aGlzIHN1YmplY3QncyBhdHRlc3RhdGlvbiwgYW5kIGl0IGhhcyBub3QKZXhwaXJlZDogb25seSB0aGF0IHZlcmlmaWVyIGF0dGVzdHMgaXQgYWdhaW4sIHVubGVzcyB0aGUgY291bmNpbCB0YWtlcwp0aGUgY2FzZSBvdmVyIChgUmV2b2tlYCwgdGhlbiBgVW5ibG9ja2ApLgAAABhSZXZva2VkQnlBbm90aGVyVmVyaWZpZXIAAAAP",
        "AAAAAgAAAGVFdmVyeSBjaGFuZ2UgdG8gdGhlIGNvdW5jaWwgb3IgdG8gdGhlIHZlcmlmaWVycyBnb2VzIHRocm91Z2ggYSBwcm9wb3NhbAp0aGF0IGEgc2Vjb25kIGFkbWluIGFwcHJvdmVzLgAAAAAAAAAAAAAGQWN0aW9uAAAAAAAHAAAAAQAAADNBY2NyZWRpdHMgYSB2ZXJpZmllciwgb3IgY2hhbmdlcyBpdHMgYWNjcmVkaXRhdGlvbi4AAAAAEEFjY3JlZGl0VmVyaWZpZXIAAAABAAAH0AAAAA5WZXJpZmllckNoYW5nZQAAAAAAAQAAAAAAAAAOUmVtb3ZlVmVyaWZpZXIAAAAAAAEAAAATAAAAAQAAAAAAAAAIQWRkQWRtaW4AAAABAAAAEwAAAAEAAAAAAAAAC1JlbW92ZUFkbWluAAAAAAEAAAATAAAAAQAAAMRSZXZva2VzIGFuIGF0dGVzdGF0aW9uLCBlLmcuIHdoZW4gaXRzIHZlcmlmaWVyIGlzIGdvbmUgb3IgYSBmcmF1ZCBpcwpmb3VuZCBhZnRlciB0aGUgZmFjdC4gVGhlIHN1YmplY3QgaXMgYWxzbyBibG9ja2VkOiBubyB2ZXJpZmllciBjYW4KYXR0ZXN0IGl0IGFnYWluIGZvciB0aGF0IGtpbmQgdW50aWwgdGhlIGNvdW5jaWwgdW5ibG9ja3MgaXQuAAAABlJldm9rZQAAAAAAAQAAB9AAAAAOQXR0ZXN0YXRpb25LZXkAAAAAAAEAAAB9TGlmdHMgdGhlIGJsb2NrIGEgY291bmNpbCBgUmV2b2tlYCBsZWZ0LCBzbyB2ZXJpZmllcnMgbWF5IGF0dGVzdCB0aGUKc3ViamVjdCBhZ2Fpbi4gRG9lcyBub3QgcmVzdG9yZSB0aGUgcmV2b2tlZCBhdHRlc3RhdGlvbi4AAAAAAAAHVW5ibG9jawAAAAABAAAH0AAAAA5BdHRlc3RhdGlvbktleQAAAAAAAQAAAAAAAAAHVXBncmFkZQAAAAABAAAD7gAAACA=",
        "AAAAAQAAAAAAAAAAAAAACFByb3Bvc2FsAAAABwAAAAAAAAAGYWN0aW9uAAAAAAfQAAAABkFjdGlvbgAAAAAAAAAAAApjcmVhdGVkX2F0AAAAAAAGAAAAAAAAAApkZWNpZGVkX2F0AAAAAAAGAAAAAAAAAApkZWNpZGVkX2J5AAAAAAPoAAAAEwAAAAAAAAACaWQAAAAAAAYAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAAAAAAGc3RhdHVzAAAAAAfQAAAADlByb3Bvc2FsU3RhdHVzAAA=",
        "AAAAAQAAADRUaGUgY3VycmVudCBhdHRlc3RhdGlvbiBvZiBvbmUgc3ViamVjdCBmb3Igb25lIGtpbmQuAAAAAAAAAAtBdHRlc3RhdGlvbgAAAAAJAAAAAAAAAA1ldmlkZW5jZV9oYXNoAAAAAAAD7gAAACAAAAAAAAAACmV4cGlyZXNfYXQAAAAAAAYAAAAAAAAACWlzc3VlZF9hdAAAAAAAAAYAAAAAAAAABGtpbmQAAAfQAAAADElkZW50aXR5S2luZAAAAAAAAAAFbGV2ZWwAAAAAAAAEAAAALjAgd2hpbGUgYWN0aXZlOyBvdGhlcndpc2Ugd2hlbiBpdCB3YXMgcmV2b2tlZC4AAAAAAApyZXZva2VkX2F0AAAAAAAGAAAAT1RoZSBjb3VuY2lsIHJldm9rZWQgaXQgKGFuZCBibG9ja2VkIHRoZSBzdWJqZWN0KSwgcmF0aGVyIHRoYW4gaXRzIG93bgp2ZXJpZmllci4AAAAAEnJldm9rZWRfYnlfY291bmNpbAAAAAAAAQAAAAAAAAALc3ViamVjdF9yZWYAAAAD7gAAACAAAAAAAAAACHZlcmlmaWVyAAAAEw==",
        "AAAAAQAAACdXaGF0IGFuIGFjY3JlZGl0ZWQgdmVyaWZpZXIgbWF5IGF0dGVzdC4AAAAAAAAAAA1BY2NyZWRpdGF0aW9uAAAAAAAABAAAAH1Eb21haW4gd2hvc2UgYHN0ZWxsYXIudG9tbGAgKFNFUC0xKSBsaXN0cyBpdHMgYEtZQ19TRVJWRVJgIChTRVAtMTIpCmFuZCBgV0VCX0FVVEhfRU5EUE9JTlRgIChTRVAtMTApLCBlLmcuIGBreWMuZXhhbXBsZS5vcmdgLgAAAAAAAAtob21lX2RvbWFpbgAAAAAQAAAAGU1heSB2ZXJpZnkgb3JnYW5pc2F0aW9ucy4AAAAAAAADa3liAAAAAAEAAAAbTWF5IHZlcmlmeSBuYXR1cmFsIHBlcnNvbnMuAAAAAANreWMAAAAAAQAAAEBIaWdoZXN0IGxldmVsIGl0IG1heSBhdHRlc3QgKGBMRVZFTF9CQVNJQ2Agb3IgYExFVkVMX0VOSEFOQ0VEYCkuAAAACW1heF9sZXZlbAAAAAAAAAQ=",
        "AAAAAQAAAAAAAAAAAAAADkF0dGVzdGF0aW9uS2V5AAAAAAACAAAAAAAAAARraW5kAAAH0AAAAAxJZGVudGl0eUtpbmQAAAAAAAAAB3N1YmplY3QAAAAAEw==",
        "AAAAAgAAAEpXaGVyZSBhIHN1YmplY3Qgc3RhbmRzLCByb3VnaGx5IHRoZSBTRVAtMTIgYHN0YXR1c2AgYXMgc2VlbiBvbiB0aGUgbGVkZ2VyLgAAAAAAAAAAAA5JZGVudGl0eVN0YXR1cwAAAAAABQAAAAAAAABdTmV2ZXIgYXR0ZXN0ZWQgKFNFUC0xMjogYE5FRURTX0lORk9gLCBgUFJPQ0VTU0lOR2Agb3IgYFJFSkVDVEVEYCwKd2hpY2ggc3RheSBvZmYgdGhlIGxlZGdlcikuAAAAAAAABE5vbmUAAAAAAAAAKEF0dGVzdGVkIGFuZCB2YWxpZCAoU0VQLTEyOiBgQUNDRVBURURgKS4AAAAIVmVyaWZpZWQAAAAAAAAAOEF0dGVzdGVkLCBidXQgcGFzdCBgZXhwaXJlc19hdGA6IG11c3QgYmUgdmVyaWZpZWQgYWdhaW4uAAAAB0V4cGlyZWQAAAAAAAAAACpSZXZva2VkIGJ5IGl0cyB2ZXJpZmllciBvciBieSB0aGUgY291bmNpbC4AAAAAAAdSZXZva2VkAAAAAAAAAAAySXRzIHZlcmlmaWVyIGxvc3QgdGhlIGFjY3JlZGl0YXRpb24gZm9yIHRoaXMga2luZC4AAAAAAA9WZXJpZmllclJlbW92ZWQA",
        "AAAAAgAAAAAAAAAAAAAADlByb3Bvc2FsU3RhdHVzAAAAAAADAAAAAAAAAAAAAAAHUGVuZGluZwAAAAAAAAAAAAAAAAhFeGVjdXRlZAAAAAAAAAAAAAAACFJlamVjdGVk",
        "AAAAAQAAAAAAAAAAAAAADlZlcmlmaWVyQ2hhbmdlAAAAAAACAAAAAAAAAA1hY2NyZWRpdGF0aW9uAAAAAAAH0AAAAA1BY2NyZWRpdGF0aW9uAAAAAAAAAAAAAAh2ZXJpZmllcgAAABM=",
        "AAAABQAAACFUb3BpY3M6IGAoImFkbWluX2FkZGVkIiwgYWRtaW4pYC4AAAAAAAAAAAAACkFkbWluQWRkZWQAAAAAAAEAAAALYWRtaW5fYWRkZWQAAAAAAQAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAQAAAAI=",
        "AAAABQAAACNUb3BpY3M6IGAoImFkbWluX3JlbW92ZWQiLCBhZG1pbilgLgAAAAAAAAAADEFkbWluUmVtb3ZlZAAAAAEAAAANYWRtaW5fcmVtb3ZlZAAAAAAAAAEAAAAAAAAABWFkbWluAAAAAAAAEwAAAAEAAAAC",
        "AAAABQAAAMZUb3BpY3M6IGAoImlkZW50aXR5X3Jldm9rZWQiLCBzdWJqZWN0KWAuIGByZWFzb25gIGlzIGEgc2hvcnQgY29kZSBzdWNoIGFzCmBmcmF1ZGAsIGBzYW5jdGlvbnNgLCBgZG9jc19leHBgIG9yIGBlcmFzZWRgICh0aGUgc3ViamVjdCBhc2tlZCB0aGUKdmVyaWZpZXIgdG8gZGVsZXRlIGl0cyBkYXRhLCBTRVAtMTIgYERFTEVURSAvY3VzdG9tZXJgKS4AAAAAAAAAAAAPSWRlbnRpdHlSZXZva2VkAAAAAAEAAAAQaWRlbnRpdHlfcmV2b2tlZAAAAAQAAAAAAAAAB3N1YmplY3QAAAAAEwAAAAEAAAAAAAAABGtpbmQAAAfQAAAADElkZW50aXR5S2luZAAAAAAAAAAAAAAACnJldm9rZWRfYnkAAAAAABMAAAAAAAAAAAAAAAZyZWFzb24AAAAAABEAAAAAAAAAAg==",
        "AAAABQAAACNUb3BpY3M6IGAoInByb3Bvc2FsX2NyZWF0ZWQiLCBpZClgLgAAAAAAAAAAD1Byb3Bvc2FsQ3JlYXRlZAAAAAABAAAAEHByb3Bvc2FsX2NyZWF0ZWQAAAADAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAAAAAAAAAAABGtpbmQAAAARAAAAAAAAAAI=",
        "AAAABQAAAGVUb3BpY3M6IGAoInZlcmlmaWVyX3JlbW92ZWQiLCB2ZXJpZmllcilgLiBJdHMgYXR0ZXN0YXRpb25zIHN0b3AgY291bnRpbmcKYXMgdmVyaWZpZWQgZnJvbSB0aGlzIHBvaW50LgAAAAAAAAAAAAAPVmVyaWZpZXJSZW1vdmVkAAAAAAEAAAAQdmVyaWZpZXJfcmVtb3ZlZAAAAAEAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAEAAAAC",
        "AAAABQAAAFJUb3BpY3M6IGAoImNvbnRyYWN0X3VwZ3JhZGVkIiwgcHJvcG9zYWxfaWQpYC4gRW1pdHRlZCBiZWZvcmUgdGhlIGNvZGUgaXMKcmVwbGFjZWQuAAAAAAAAAAAAEENvbnRyYWN0VXBncmFkZWQAAAABAAAAEWNvbnRyYWN0X3VwZ3JhZGVkAAAAAAAABAAAAAAAAAALcHJvcG9zYWxfaWQAAAAABgAAAAEAAAAAAAAACXdhc21faGFzaAAAAAAAA+4AAAAgAAAAAAAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAAAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAAAAAAI=",
        "AAAABQAAAHNUb3BpY3M6IGAoImlkZW50aXR5X2F0dGVzdGVkIiwgc3ViamVjdClgLiBBIHZlcmlmaWVyIGF0dGVzdGVkIGEgc3ViamVjdCwKb3IgYXR0ZXN0ZWQgaXQgYWdhaW4gKHJlbmV3YWwsIG5ldyBsZXZlbCkuAAAAAAAAAAAQSWRlbnRpdHlBdHRlc3RlZAAAAAEAAAARaWRlbnRpdHlfYXR0ZXN0ZWQAAAAAAAAHAAAAAAAAAAdzdWJqZWN0AAAAABMAAAABAAAAAAAAAARraW5kAAAH0AAAAAxJZGVudGl0eUtpbmQAAAAAAAAAAAAAAAVsZXZlbAAAAAAAAAQAAAAAAAAAAAAAAAh2ZXJpZmllcgAAABMAAAAAAAAAAAAAAAtzdWJqZWN0X3JlZgAAAAPuAAAAIAAAAAAAAAAAAAAADWV2aWRlbmNlX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAAAAAACmV4cGlyZXNfYXQAAAAAAAYAAAAAAAAAAg==",
        "AAAABQAAACRUb3BpY3M6IGAoInByb3Bvc2FsX2V4ZWN1dGVkIiwgaWQpYC4AAAAAAAAAEFByb3Bvc2FsRXhlY3V0ZWQAAAABAAAAEXByb3Bvc2FsX2V4ZWN1dGVkAAAAAAAABAAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAARraW5kAAAAEQAAAAAAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAAAAAAAAAAACGFwcHJvdmVyAAAAEwAAAAAAAAAC",
        "AAAABQAAACRUb3BpY3M6IGAoInByb3Bvc2FsX3JlamVjdGVkIiwgaWQpYC4AAAAAAAAAEFByb3Bvc2FsUmVqZWN0ZWQAAAABAAAAEXByb3Bvc2FsX3JlamVjdGVkAAAAAAAAAgAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAtyZWplY3RlZF9ieQAAAAATAAAAAAAAAAI=",
        "AAAABQAAALtUb3BpY3M6IGAoImlkZW50aXR5X3VuYmxvY2tlZCIsIHN1YmplY3QpYC4gVGhlIGNvdW5jaWwgbGlmdGVkIHRoZSBibG9jawppdHMgYFJldm9rZWAgbGVmdCAoYW4gYGlkZW50aXR5X3Jldm9rZWRgIHdpdGggcmVhc29uIGBjb3VuY2lsYCk6IHZlcmlmaWVycwptYXkgYXR0ZXN0IHRoZSBzdWJqZWN0IGZvciBga2luZGAgYWdhaW4uAAAAAAAAAAARSWRlbnRpdHlVbmJsb2NrZWQAAAAAAAABAAAAEmlkZW50aXR5X3VuYmxvY2tlZAAAAAAAAgAAAAAAAAAHc3ViamVjdAAAAAATAAAAAQAAAAAAAAAEa2luZAAAB9AAAAAMSWRlbnRpdHlLaW5kAAAAAAAAAAI=",
        "AAAABQAAAFhUb3BpY3M6IGAoInZlcmlmaWVyX2FjY3JlZGl0ZWQiLCB2ZXJpZmllcilgLiBBbHNvIGVtaXR0ZWQgd2hlbiBhbgphY2NyZWRpdGF0aW9uIGNoYW5nZXMuAAAAAAAAABJWZXJpZmllckFjY3JlZGl0ZWQAAAAAAAEAAAATdmVyaWZpZXJfYWNjcmVkaXRlZAAAAAAFAAAAAAAAAAh2ZXJpZmllcgAAABMAAAABAAAAAAAAAANreWMAAAAAAQAAAAAAAAAAAAAAA2t5YgAAAAABAAAAAAAAAAAAAAAJbWF4X2xldmVsAAAAAAAABAAAAAAAAAAAAAAAC2hvbWVfZG9tYWluAAAAABAAAAAAAAAAAg==",
        "AAAAAAAAAAAAAAAGYWRtaW5zAAAAAAAAAAAAAQAAA+oAAAAT",
        "AAAAAAAAAdZSZWNvcmRzIHRoYXQgYHZlcmlmaWVyYCBhY2NlcHRlZCBgc3ViamVjdGAgYWZ0ZXIgaXRzIFNFUC0xMiByZXZpZXcuClJlcGxhY2VzIGFueSBlYXJsaWVyIGF0dGVzdGF0aW9uIG9mIHRoZSBzYW1lIGtpbmQgKHJlbmV3YWwgb3IgYSBuZXcKbGV2ZWwpLiBPbmx5IGFuIGFjY3JlZGl0ZWQgdmVyaWZpZXIgbWF5IGF0dGVzdCwgd2l0aGluIGl0cyBraW5kcyBhbmQKbGV2ZWwsIGFuZCBuZXZlciBpdHMgb3duIGFkZHJlc3MuIEFuIGF0dGVzdGF0aW9uIGl0cyB2ZXJpZmllciByZXZva2VkCmNhbiBvbmx5IGJlIHJlcGxhY2VkIGJ5IHRoYXQgdmVyaWZpZXIgdW50aWwgaXQgd291bGQgaGF2ZSBleHBpcmVkCihgUmV2b2tlZEJ5QW5vdGhlclZlcmlmaWVyYCksIGFuZCBvbmUgdGhlIGNvdW5jaWwgcmV2b2tlZCBub3QgYXQgYWxsCnVudGlsIHRoZSBjb3VuY2lsIHVuYmxvY2tzIHRoZSBzdWJqZWN0IChgQmxvY2tlZEJ5Q291bmNpbGApLgAAAAAABmF0dGVzdAAAAAAAAwAAAAAAAAAIdmVyaWZpZXIAAAATAAAAAAAAAAdzdWJqZWN0AAAAABMAAAAAAAAABWNsYWltAAAAAAAH0AAAAAVDbGFpbQAAAAAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAAFZSZWplY3RzIGEgcGVuZGluZyBwcm9wb3NhbC4gQW55IGFkbWluIG1heSByZWplY3Q7IHRoZSBwcm9wb3NlciBtYXkKd2l0aGRyYXcgdGhlaXIgb3duLgAAAAAABnJlamVjdAAAAAAAAgAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAALxSZXZva2VzIGFuIGF0dGVzdGF0aW9uIHRoaXMgdmVyaWZpZXIgaXNzdWVkLCB3aXRoIGEgc2hvcnQgcmVhc29uIGNvZGUKKGBmcmF1ZGAsIGBzYW5jdGlvbnNgLCBgZG9jc19leHBgLCBgZXJhc2VkYCwgLi4uKS4gVGhlIGNvdW5jaWwgY2FuCnJldm9rZSBhbnkgYXR0ZXN0YXRpb24gdGhyb3VnaCBhIGBSZXZva2VgIHByb3Bvc2FsLgAAAAZyZXZva2UAAAAAAAQAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAHc3ViamVjdAAAAAATAAAAAAAAAARraW5kAAAH0AAAAAxJZGVudGl0eUtpbmQAAAAAAAAABnJlYXNvbgAAAAAAEQAAAAEAAAPpAAAAAgAAAAM=",
        "AAAAAAAAACJXaGVyZSBgc3ViamVjdGAgc3RhbmRzIGZvciBga2luZGAuAAAAAAAGc3RhdHVzAAAAAAACAAAAAAAAAAdzdWJqZWN0AAAAABMAAAAAAAAABGtpbmQAAAfQAAAADElkZW50aXR5S2luZAAAAAEAAAfQAAAADklkZW50aXR5U3RhdHVzAAA=",
        "AAAAAAAAAFNBcHByb3ZlcyBhbmQgZXhlY3V0ZXMgYSBwcm9wb3NhbC4gVGhlIGFwcHJvdmVyIGlzIGFuIGFkbWluIG90aGVyIHRoYW4KdGhlIHByb3Bvc2VyLgAAAAAHYXBwcm92ZQAAAAACAAAAAAAAAAhhcHByb3ZlcgAAABMAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAACAAAAAw==",
        "AAAAAAAAAF5PcGVucyBhIHByb3Bvc2FsLiBPbmx5IGFkbWlucyBwcm9wb3NlOyBldmVyeSBhY3Rpb24gaXMgdmFsaWRhdGVkIGhlcmUKYW5kIGFnYWluIHdoZW4gYXBwcm92ZWQuAAAAAAAHcHJvcG9zZQAAAAACAAAAAAAAAAhwcm9wb3NlcgAAABMAAAAAAAAABmFjdGlvbgAAAAAH0AAAAAZBY3Rpb24AAAAAAAEAAAPpAAAABgAAAAM=",
        "AAAAAAAAAAAAAAAIcHJvcG9zYWwAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPoAAAH0AAAAAhQcm9wb3NhbA==",
        "AAAAAAAAAAAAAAAIdmVyaWZpZXIAAAABAAAAAAAAAAh2ZXJpZmllcgAAABMAAAABAAAD6AAAB9AAAAANQWNjcmVkaXRhdGlvbgAAAA==",
        "AAAAAAAAAAAAAAAJdmVyaWZpZXJzAAAAAAAAAAAAAAEAAAPsAAAAEwAAB9AAAAANQWNjcmVkaXRhdGlvbgAAAA==",
        "AAAAAAAAAERXaGV0aGVyIHRoZSBjb3VuY2lsIGJsb2NrcyBuZXcgYXR0ZXN0YXRpb25zIG9mIGBzdWJqZWN0YCBmb3IgYGtpbmRgLgAAAAppc19ibG9ja2VkAAAAAAACAAAAAAAAAAdzdWJqZWN0AAAAABMAAAAAAAAABGtpbmQAAAfQAAAADElkZW50aXR5S2luZAAAAAEAAAAB",
        "AAAAAAAAAD1UaGUgbGF0ZXN0IGF0dGVzdGF0aW9uIG9mIGBzdWJqZWN0YCBmb3IgYGtpbmRgLCB2YWxpZCBvciBub3QuAAAAAAAAC2F0dGVzdGF0aW9uAAAAAAIAAAAAAAAAB3N1YmplY3QAAAAAEwAAAAAAAAAEa2luZAAAB9AAAAAMSWRlbnRpdHlLaW5kAAAAAQAAA+gAAAfQAAAAC0F0dGVzdGF0aW9uAA==",
        "AAAAAAAAASFUcnVlIHdoZW4gYHN1YmplY3RgIGhvbGRzIGEgdmFsaWQgYXR0ZXN0YXRpb24gb2YgYGtpbmRgIGF0CmBtaW5fbGV2ZWxgIG9yIGFib3ZlIChjYXBwZWQgYXQgaXRzIHZlcmlmaWVyJ3MgY3VycmVudCBgbWF4X2xldmVsYCkuClRoaXMgaXMgd2hhdCB0cmVhc3VyaWVzIGNhbGwgYmVmb3JlIGFjY2VwdGluZyBmdW5kcywgYW5kIHdoYXQgYQpkb25vcidzIHdhbGxldCBjYWxscyBiZWZvcmUgZG9uYXRpbmcuIEEgeWVzIGtlZXBzIHRoZSBhdHRlc3RhdGlvbiBvbgp0aGUgbGVkZ2VyIHVudGlsIGl0IGV4cGlyZXMuAAAAAAAAC2lzX3ZlcmlmaWVkAAAAAAMAAAAAAAAAB3N1YmplY3QAAAAAEwAAAAAAAAAEa2luZAAAB9AAAAAMSWRlbnRpdHlLaW5kAAAAAAAAAAltaW5fbGV2ZWwAAAAAAAAEAAAAAQAAAAE=",
        "AAAAAAAAAMxDcmVhdGVzIHRoZSByZWdpc3RyeSB3aXRoIGl0cyBjb3VuY2lsLiBBdCBsZWFzdCB0d28gZGlzdGluY3QgYWRtaW5zCmFyZSByZXF1aXJlZCwgc28gdGhhdCBldmVyeSBjaGFuZ2UgY2FuIGJlIGFwcHJvdmVkIGJ5IHNvbWVvbmUgb3RoZXIKdGhhbiBpdHMgcHJvcG9zZXIuIFZlcmlmaWVycyBhcmUgYWNjcmVkaXRlZCBhZnRlcndhcmRzLCBieSBwcm9wb3NhbC4AAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABmFkbWlucwAAAAAD6gAAABMAAAAA",
        "AAAAAgAAACBXaGF0IGFuIGF0dGVzdGF0aW9uIHZvdWNoZXMgZm9yLgAAAAAAAAAMSWRlbnRpdHlLaW5kAAAAAgAAAAAAAABCS25vdyBZb3VyIEN1c3RvbWVyOiBhIG5hdHVyYWwgcGVyc29uLCBzdWNoIGFzIGFuIGluZGl2aWR1YWwgZG9ub3IuAAAAAAADS3ljAAAAAAAAAABdS25vdyBZb3VyIEJ1c2luZXNzOiBhbiBvcmdhbmlzYXRpb24sIHN1Y2ggYXMgYSBmb3VuZGF0aW9uLCBpdHMKdHJlYXN1cnkgb3IgYSBjb3Jwb3JhdGUgZG9ub3IuAAAAAAAAA0t5YgA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    admins: this.txFromJSON<Array<string>>,
        attest: this.txFromJSON<Result<void>>,
        reject: this.txFromJSON<Result<void>>,
        revoke: this.txFromJSON<Result<void>>,
        status: this.txFromJSON<IdentityStatus>,
        approve: this.txFromJSON<Result<void>>,
        propose: this.txFromJSON<Result<u64>>,
        proposal: this.txFromJSON<Option<Proposal>>,
        verifier: this.txFromJSON<Option<Accreditation>>,
        verifiers: this.txFromJSON<Map<string, Accreditation>>,
        is_blocked: this.txFromJSON<boolean>,
        attestation: this.txFromJSON<Option<Attestation>>,
        is_verified: this.txFromJSON<boolean>
  }
}