//! Identity checks shared by the identity registry and the contracts that
//! consult it.
//!
//! `identity-registry` keeps attestations issued by accredited verifiers
//! (KYC/KYB providers that run a SEP-12 server). Other contracts, such as
//! `budget-treasury`, ask it whether an address is verified through
//! [`IdentityRegistryClient`], without depending on its code. See
//! `docs/identity.md`.

use soroban_sdk::{contractclient, contracttype, Address, Env};

/// What an attestation vouches for.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IdentityKind {
    /// Know Your Customer: a natural person, such as an individual donor.
    Kyc,
    /// Know Your Business: an organisation, such as a foundation, its
    /// treasury or a corporate donor.
    Kyb,
}

/// Identity was checked against the basic SEP-9 fields: name, national id or
/// registration number, country (and, for an organisation, its registry
/// record).
pub const LEVEL_BASIC: u32 = 1;

/// On top of the basic level: identity document and liveness for a person;
/// legal representative and beneficial owners for an organisation.
pub const LEVEL_ENHANCED: u32 = 2;

/// The part of the identity registry other contracts call.
#[contractclient(name = "IdentityRegistryClient")]
pub trait IdentityRegistryInterface {
    /// True when `subject` holds an attestation of `kind` at `min_level` or
    /// above that is not expired, not revoked, and whose verifier is still
    /// accredited for that kind.
    fn is_verified(env: Env, subject: Address, kind: IdentityKind, min_level: u32) -> bool;
}
