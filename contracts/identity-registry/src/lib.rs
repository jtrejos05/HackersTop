//! # identity-registry
//!
//! Answers the two questions of KYC/KYB for Proof of Spend:
//!
//! * **How does a foundation know who donates?** A donor is verified (KYC for
//!   a person, KYB for a company) by an accredited verifier, and a treasury
//!   can refuse funds from unverified addresses.
//! * **How does a donor know the foundation is real?** The foundation's
//!   treasury is verified (KYB) the same way, and its attestation carries a
//!   hash of its registration number that anyone can recompute.
//!
//! Verifiers are KYC/KYB providers that run a SEP-12 server; they are
//! accredited by a council of admins, two of whom must agree on every change.
//! The ledger only holds hashes: personal data stays with the verifier
//! (`docs/identity.md`).
#![no_std]

mod contract;
mod events;
mod storage;
mod types;

#[cfg(test)]
mod test;

pub use contract::{IdentityRegistry, IdentityRegistryClient, MAX_ADMINS, MAX_VERIFIERS};
pub use events::{
    AdminAdded, AdminRemoved, ContractUpgraded, IdentityAttested, IdentityRevoked,
    IdentityUnblocked, ProposalCreated, ProposalExecuted, ProposalRejected, VerifierAccredited,
    VerifierRemoved,
};
pub use storage::DataKey;
pub use truway_common::identity::{IdentityKind, LEVEL_BASIC, LEVEL_ENHANCED};
pub use types::{
    Accreditation, Action, Attestation, AttestationKey, Claim, Error, IdentityStatus, Proposal,
    ProposalStatus, VerifierChange, MAX_VALIDITY_SECS,
};
