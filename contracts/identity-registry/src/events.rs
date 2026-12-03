//! Events of `identity-registry/1`. See `docs/identity.md`, section 5.
//! Names and fields are part of the interface. No event carries personal
//! data: subjects appear as addresses and identifiers only as hashes.

use soroban_sdk::{contractevent, Address, BytesN, String, Symbol};
use truway_common::identity::IdentityKind;

/// Topics: `("identity_attested", subject)`. A verifier attested a subject,
/// or attested it again (renewal, new level).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IdentityAttested {
    #[topic]
    pub subject: Address,
    pub kind: IdentityKind,
    pub level: u32,
    pub verifier: Address,
    pub subject_ref: BytesN<32>,
    pub evidence_hash: BytesN<32>,
    pub expires_at: u64,
}

/// Topics: `("identity_revoked", subject)`. `reason` is a short code such as
/// `fraud`, `sanctions`, `docs_exp` or `erased` (the subject asked the
/// verifier to delete its data, SEP-12 `DELETE /customer`).
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IdentityRevoked {
    #[topic]
    pub subject: Address,
    pub kind: IdentityKind,
    pub revoked_by: Address,
    pub reason: Symbol,
}

/// Topics: `("identity_unblocked", subject)`. The council lifted the block
/// its `Revoke` left (an `identity_revoked` with reason `council`): verifiers
/// may attest the subject for `kind` again.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IdentityUnblocked {
    #[topic]
    pub subject: Address,
    pub kind: IdentityKind,
}

/// Topics: `("verifier_accredited", verifier)`. Also emitted when an
/// accreditation changes.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifierAccredited {
    #[topic]
    pub verifier: Address,
    pub kyc: bool,
    pub kyb: bool,
    pub max_level: u32,
    pub home_domain: String,
}

/// Topics: `("verifier_removed", verifier)`. Its attestations stop counting
/// as verified from this point.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifierRemoved {
    #[topic]
    pub verifier: Address,
}

/// Topics: `("admin_added", admin)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminAdded {
    #[topic]
    pub admin: Address,
}

/// Topics: `("admin_removed", admin)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminRemoved {
    #[topic]
    pub admin: Address,
}

/// Topics: `("proposal_created", id)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalCreated {
    #[topic]
    pub id: u64,
    pub proposer: Address,
    pub kind: Symbol,
}

/// Topics: `("proposal_executed", id)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalExecuted {
    #[topic]
    pub id: u64,
    pub kind: Symbol,
    pub proposer: Address,
    pub approver: Address,
}

/// Topics: `("proposal_rejected", id)`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalRejected {
    #[topic]
    pub id: u64,
    pub rejected_by: Address,
}

/// Topics: `("contract_upgraded", proposal_id)`. Emitted before the code is
/// replaced.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ContractUpgraded {
    #[topic]
    pub proposal_id: u64,
    pub wasm_hash: BytesN<32>,
    pub proposer: Address,
    pub approver: Address,
}
