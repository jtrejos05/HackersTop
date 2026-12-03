//! Building blocks shared by Truway's Soroban contracts.
//!
//! Anything more than one contract needs lives here, so that every contract
//! applies the same policy: the storage TTL policy, and the identity types
//! and client that `budget-treasury` uses to ask `identity-registry` whether
//! a donor is verified (KYC/KYB).
#![no_std]

pub mod identity;
pub mod ttl;
