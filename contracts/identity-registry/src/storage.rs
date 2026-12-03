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

pub(crate) fn set_attestation(env: &Env, key: &AttestationKey, attestation: &Attestation) {
    let k = DataKey::Attestation(key.clone());
    env.storage().persistent().set(&k, attestation);
    ttl::extend_persistent(env, &k);
}
