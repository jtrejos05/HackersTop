use soroban_sdk::{contracttype, Address, Env, Map, Vec};
use truway_common::ttl;

use crate::types::{Accreditation, Attestation, AttestationKey, Proposal};

/// Storage keys. Variant names are part of the on-ledger encoding: never
/// rename or remove one used by a deployed instance without a migration.
#[contracttype]
pub enum DataKey {
    Admins,
    Verifiers,
    NextId,
    Proposal(u64),
    Attestation(AttestationKey),
    /// Present while the council blocks new attestations of a subject.
    Blocked(AttestationKey),
}

pub(crate) fn admins(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Admins)
        .unwrap_or_else(|| Vec::new(env))
}

pub(crate) fn set_admins(env: &Env, admins: &Vec<Address>) {
    env.storage().instance().set(&DataKey::Admins, admins);
}

pub(crate) fn verifiers(env: &Env) -> Map<Address, Accreditation> {
    env.storage()
        .instance()
        .get(&DataKey::Verifiers)
        .unwrap_or_else(|| Map::new(env))
}

pub(crate) fn set_verifiers(env: &Env, verifiers: &Map<Address, Accreditation>) {
    env.storage().instance().set(&DataKey::Verifiers, verifiers);
}

pub(crate) fn next_id(env: &Env) -> u64 {
    let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
    env.storage().instance().set(&DataKey::NextId, &(id + 1));
    id
}

pub(crate) fn proposal(env: &Env, id: u64) -> Option<Proposal> {
    env.storage().persistent().get(&DataKey::Proposal(id))
}

pub(crate) fn set_proposal(env: &Env, proposal: &Proposal) {
    let key = DataKey::Proposal(proposal.id);
    env.storage().persistent().set(&key, proposal);
    ttl::extend_persistent(env, &key);
}

pub(crate) fn attestation(env: &Env, key: &AttestationKey) -> Option<Attestation> {
    env.storage()
        .persistent()
        .get(&DataKey::Attestation(key.clone()))
}

/// Stores an attestation and keeps it on the ledger until it expires, as far
/// as the network's maximum TTL allows. Every `is_verified` that answers yes
/// extends it again (`keep_attestation`), so an attestation in use outlives
/// that maximum.
pub(crate) fn set_attestation(env: &Env, key: &AttestationKey, attestation: &Attestation) {
    let k = DataKey::Attestation(key.clone());
    env.storage().persistent().set(&k, attestation);
    keep_attestation(env, key, attestation.expires_at);
}

pub(crate) fn keep_attestation(env: &Env, key: &AttestationKey, expires_at: u64) {
    let k = DataKey::Attestation(key.clone());
    let left = expires_at.saturating_sub(env.ledger().timestamp());
    let needed = u32::try_from(left / ttl::SECS_PER_LEDGER)
        .unwrap_or(u32::MAX)
        .saturating_add(ttl::DAY_IN_LEDGERS);
    let to = needed.max(ttl::BUMP_TO).min(env.storage().max_ttl());
    // Top up only once the TTL has fallen a month (or half) short, so that
    // frequent reads do not pay for an extension each time.
    let threshold = to - ttl::BUMP_THRESHOLD.min(to / 2);
    env.storage().persistent().extend_ttl(&k, threshold, to);
}

pub(crate) fn is_blocked(env: &Env, key: &AttestationKey) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Blocked(key.clone()))
}

pub(crate) fn set_blocked(env: &Env, key: &AttestationKey, blocked: bool) {
    let k = DataKey::Blocked(key.clone());
    if blocked {
        env.storage().persistent().set(&k, &true);
        ttl::extend_persistent(env, &k);
    } else {
        env.storage().persistent().remove(&k);
    }
}
