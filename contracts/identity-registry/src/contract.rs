use soroban_sdk::{
    contract, contractimpl, contractmeta, panic_with_error, symbol_short, Address,
    ContractExecutable, Env, Map, Symbol, Vec,
};
use truway_common::identity::{IdentityKind, LEVEL_ENHANCED};
use truway_common::ttl;

use crate::events::{
    AdminAdded, AdminRemoved, ContractUpgraded, IdentityAttested, IdentityRevoked,
    IdentityUnblocked, ProposalCreated, ProposalExecuted, ProposalRejected, VerifierAccredited,
    VerifierRemoved,
};
use crate::storage;
use crate::types::{
    Accreditation, Action, Attestation, AttestationKey, Claim, Error, IdentityStatus, Proposal,
    ProposalStatus, VerifierChange, MAX_VALIDITY_SECS,
};

// Declares the event format, so indexers and wallets recognise the registry.
contractmeta!(key = "event_schema", val = "identity-registry/1");

/// Admins live in instance storage, loaded on every call.
pub const MAX_ADMINS: u32 = 16;

/// Verifiers live in instance storage, loaded on every call (including every
/// `is_verified` a treasury makes). A registry accredits a handful of KYC/KYB
/// providers, not every compliance officer.
pub const MAX_VERIFIERS: u32 = 32;

#[contract]
pub struct IdentityRegistry;

fn is_admin(env: &Env, who: &Address) -> bool {
    storage::admins(env).contains(who)
}

fn kind_of(action: &Action) -> Symbol {
    match action {
        Action::AccreditVerifier(_) => symbol_short!("accredit"),
        Action::RemoveVerifier(_) => symbol_short!("rm_verif"),
        Action::AddAdmin(_) => symbol_short!("add_admin"),
        Action::RemoveAdmin(_) => symbol_short!("rm_admin"),
        Action::Revoke(_) => symbol_short!("revoke"),
        Action::Unblock(_) => symbol_short!("unblock"),
        Action::Upgrade(_) => symbol_short!("upgrade"),
    }
}

fn check_accreditation(env: &Env, change: &VerifierChange) -> Result<(), Error> {
    let a = &change.accreditation;
    if !a.kyc && !a.kyb {
        return Err(Error::InvalidAccreditation);
    }
    if a.max_level == 0 || a.max_level > LEVEL_ENHANCED {
        return Err(Error::InvalidLevel);
    }
    let mut verifiers = storage::verifiers(env);
    verifiers.set(change.verifier.clone(), a.clone());
    if verifiers.len() > MAX_VERIFIERS {
        return Err(Error::TooManyVerifiers);
    }
    Ok(())
}

/// Admins after adding `admin`, if the result is valid.
fn admins_with(env: &Env, admin: &Address) -> Result<Vec<Address>, Error> {
    let mut admins = storage::admins(env);
    if admins.contains(admin) {
        return Err(Error::InvalidState);
    }
    admins.push_back(admin.clone());
    if admins.len() > MAX_ADMINS {
        return Err(Error::TooManyAdmins);
    }
    Ok(admins)
}

/// Admins after removing `admin`, if at least two remain.
fn admins_without(env: &Env, admin: &Address) -> Result<Vec<Address>, Error> {
    let mut admins = storage::admins(env);
    let i = admins.first_index_of(admin).ok_or(Error::NotFound)?;
    admins.remove(i);
    if admins.len() < 2 {
        return Err(Error::QuorumLost);
    }
    Ok(admins)
}

fn check_revoke(env: &Env, key: &AttestationKey) -> Result<Attestation, Error> {
    let a = storage::attestation(env, key).ok_or(Error::NotFound)?;
    if a.revoked_at != 0 {
        return Err(Error::InvalidState);
    }
    Ok(a)
}

/// The council revokes an active attestation, or takes over one its verifier
/// already revoked; never one it revoked itself.
fn check_council_revoke(env: &Env, key: &AttestationKey) -> Result<Attestation, Error> {
    let a = storage::attestation(env, key).ok_or(Error::NotFound)?;
    if a.revoked_by_council {
        return Err(Error::InvalidState);
    }
    Ok(a)
}

/// Checks that `action` can be executed against the current state.
fn validate(env: &Env, action: &Action) -> Result<(), Error> {
    match action {
        Action::AccreditVerifier(c) => check_accreditation(env, c),
        Action::RemoveVerifier(v) => storage::verifiers(env)
            .get(v.clone())
            .map(|_| ())
            .ok_or(Error::NotFound),
        Action::AddAdmin(a) => admins_with(env, a).map(|_| ()),
        Action::RemoveAdmin(a) => admins_without(env, a).map(|_| ()),
        Action::Revoke(k) => check_council_revoke(env, k).map(|_| ()),
        Action::Unblock(k) => {
            if storage::is_blocked(env, k) {
                Ok(())
            } else {
                Err(Error::NotFound)
            }
        }
        Action::Upgrade(_) => Ok(()),
    }
}

/// Where an attestation stands now, given the current verifiers.
fn status_of(
    env: &Env,
    a: &Attestation,
    verifiers: &Map<Address, Accreditation>,
) -> IdentityStatus {
    if a.revoked_at != 0 {
        return IdentityStatus::Revoked;
    }
    let accredited = verifiers
        .get(a.verifier.clone())
        .map(|acc| acc.allows(a.kind))
        .unwrap_or(false);
    if !accredited {
        return IdentityStatus::VerifierRemoved;
    }
    if env.ledger().timestamp() >= a.expires_at {
        return IdentityStatus::Expired;
    }
    IdentityStatus::Verified
}

/// The level an attestation counts for now: never above what its verifier
/// may attest today, so lowering a verifier's `max_level` also lowers what
/// it attested before.
fn effective_level(a: &Attestation, verifiers: &Map<Address, Accreditation>) -> u32 {
    verifiers
        .get(a.verifier.clone())
        .map(|acc| a.level.min(acc.max_level))
        .unwrap_or(0)
}

fn revoke_now(env: &Env, key: &AttestationKey, by: &Address, reason: Symbol) -> Result<(), Error> {
    let mut a = check_revoke(env, key)?;
    a.revoked_at = env.ledger().timestamp().max(1);
    storage::set_attestation(env, key, &a);
    publish_revoked(env, key, by, reason);
    Ok(())
}

fn council_revoke_now(env: &Env, key: &AttestationKey, by: &Address) -> Result<(), Error> {
    let mut a = check_council_revoke(env, key)?;
    if a.revoked_at == 0 {
        a.revoked_at = env.ledger().timestamp().max(1);
    }
    a.revoked_by_council = true;
    storage::set_attestation(env, key, &a);
    publish_revoked(env, key, by, symbol_short!("council"));
    Ok(())
}

fn publish_revoked(env: &Env, key: &AttestationKey, by: &Address, reason: Symbol) {
    IdentityRevoked {
        subject: key.subject.clone(),
        kind: key.kind,
        revoked_by: by.clone(),
        reason,
    }
    .publish(env);
}

#[contractimpl]
impl IdentityRegistry {
    /// Creates the registry with its council. At least two distinct admins
    /// are required, so that every change can be approved by someone other
    /// than its proposer. Verifiers are accredited afterwards, by proposal.
    pub fn __constructor(env: Env, admins: Vec<Address>) {
        let mut unique: Vec<Address> = Vec::new(&env);
        for a in admins.iter() {
            if !unique.contains(&a) {
                unique.push_back(a);
            }
        }
        if unique.len() < 2 {
            panic_with_error!(&env, Error::QuorumLost);
        }
        if unique.len() > MAX_ADMINS {
            panic_with_error!(&env, Error::TooManyAdmins);
        }
        storage::set_admins(&env, &unique);
        ttl::extend_instance(&env);
    }

    // ---- Verifiers ----

    /// Records that `verifier` accepted `subject` after its SEP-12 review.
    /// Replaces any earlier attestation of the same kind (renewal or a new
    /// level). Only an accredited verifier may attest, within its kinds and
    /// level, and never its own address. An attestation its verifier revoked
    /// can only be replaced by that verifier until it would have expired
    /// (`RevokedByAnotherVerifier`), and one the council revoked not at all
    /// until the council unblocks the subject (`BlockedByCouncil`).
    pub fn attest(
        env: Env,
        verifier: Address,
        subject: Address,
        claim: Claim,
    ) -> Result<(), Error> {
        verifier.require_auth();
        let acc = storage::verifiers(&env)
            .get(verifier.clone())
            .ok_or(Error::Unauthorized)?;
        if !acc.allows(claim.kind) {
            return Err(Error::KindNotAccredited);
        }
        if claim.level == 0 || claim.level > acc.max_level {
            return Err(Error::InvalidLevel);
        }
        if subject == verifier {
            return Err(Error::SelfAttestation);
        }
        let key = AttestationKey {
            subject: subject.clone(),
            kind: claim.kind,
        };
        if storage::is_blocked(&env, &key) {
            return Err(Error::BlockedByCouncil);
        }
        let now = env.ledger().timestamp();
        // A verifier's revocation (fraud, sanctions) stands against the other
        // verifiers until it would have expired; renewing an active
        // attestation, or one the council released, stays open to anyone.
        if let Some(prev) = storage::attestation(&env, &key) {
            if prev.revoked_at != 0
                && !prev.revoked_by_council
                && prev.verifier != verifier
                && now < prev.expires_at
            {
                return Err(Error::RevokedByAnotherVerifier);
            }
        }
        let zero = [0u8; 32];
        if claim.subject_ref.to_array() == zero || claim.evidence_hash.to_array() == zero {
            return Err(Error::EvidenceRequired);
        }
        if claim.expires_at <= now || claim.expires_at - now > MAX_VALIDITY_SECS {
            return Err(Error::InvalidExpiry);
        }
        storage::set_attestation(
            &env,
            &key,
            &Attestation {
                kind: claim.kind,
                level: claim.level,
                verifier: verifier.clone(),
                subject_ref: claim.subject_ref.clone(),
                evidence_hash: claim.evidence_hash.clone(),
                issued_at: now,
                expires_at: claim.expires_at,
                revoked_at: 0,
                revoked_by_council: false,
            },
        );
        ttl::extend_instance(&env);
        IdentityAttested {
            subject,
            kind: claim.kind,
            level: claim.level,
            verifier,
            subject_ref: claim.subject_ref,
            evidence_hash: claim.evidence_hash,
            expires_at: claim.expires_at,
        }
        .publish(&env);
        Ok(())
    }

    /// Revokes an attestation this verifier issued, with a short reason code
    /// (`fraud`, `sanctions`, `docs_exp`, `erased`, ...). The council can
    /// revoke any attestation through a `Revoke` proposal.
    pub fn revoke(
        env: Env,
        verifier: Address,
        subject: Address,
        kind: IdentityKind,
        reason: Symbol,
    ) -> Result<(), Error> {
        verifier.require_auth();
        let key = AttestationKey { subject, kind };
        let a = storage::attestation(&env, &key).ok_or(Error::NotFound)?;
        if a.verifier != verifier {
            return Err(Error::Unauthorized);
        }
        revoke_now(&env, &key, &verifier, reason)?;
        ttl::extend_instance(&env);
        Ok(())
    }

    // ---- Council ----

    /// Opens a proposal. Only admins propose; every action is validated here
    /// and again when approved.
    pub fn propose(env: Env, proposer: Address, action: Action) -> Result<u64, Error> {
        proposer.require_auth();
        if !is_admin(&env, &proposer) {
            return Err(Error::Unauthorized);
        }
        validate(&env, &action)?;
        let id = storage::next_id(&env);
        let kind = kind_of(&action);
        storage::set_proposal(
            &env,
            &Proposal {
                id,
                proposer: proposer.clone(),
                action,
                status: ProposalStatus::Pending,
                decided_by: None,
                created_at: env.ledger().timestamp(),
                decided_at: 0,
            },
        );
        ttl::extend_instance(&env);
        ProposalCreated { id, proposer, kind }.publish(&env);
        Ok(id)
    }

    /// Approves and executes a proposal. The approver is an admin other than
    /// the proposer.
    pub fn approve(env: Env, approver: Address, id: u64) -> Result<(), Error> {
        approver.require_auth();
        if !is_admin(&env, &approver) {
            return Err(Error::Unauthorized);
        }
        let mut proposal = storage::proposal(&env, id).ok_or(Error::NotFound)?;
        if proposal.status != ProposalStatus::Pending {
            return Err(Error::InvalidState);
        }
        if proposal.proposer == approver {
            return Err(Error::SelfApproval);
        }
        Self::execute(&env, &proposal, &approver)?;
        proposal.status = ProposalStatus::Executed;
        proposal.decided_by = Some(approver.clone());
        proposal.decided_at = env.ledger().timestamp();
        storage::set_proposal(&env, &proposal);
        ttl::extend_instance(&env);
        ProposalExecuted {
            id,
            kind: kind_of(&proposal.action),
            proposer: proposal.proposer.clone(),
            approver,
        }
        .publish(&env);
        Ok(())
    }

    /// Rejects a pending proposal. Any admin may reject; the proposer may
    /// withdraw their own.
    pub fn reject(env: Env, admin: Address, id: u64) -> Result<(), Error> {
        admin.require_auth();
        if !is_admin(&env, &admin) {
            return Err(Error::Unauthorized);
        }
        let mut proposal = storage::proposal(&env, id).ok_or(Error::NotFound)?;
        if proposal.status != ProposalStatus::Pending {
            return Err(Error::InvalidState);
        }
        proposal.status = ProposalStatus::Rejected;
        proposal.decided_by = Some(admin.clone());
        proposal.decided_at = env.ledger().timestamp();
        storage::set_proposal(&env, &proposal);
        ttl::extend_instance(&env);
        ProposalRejected {
            id,
            rejected_by: admin,
        }
        .publish(&env);
        Ok(())
    }

    fn execute(env: &Env, proposal: &Proposal, approver: &Address) -> Result<(), Error> {
        validate(env, &proposal.action)?;
        match &proposal.action {
            Action::AccreditVerifier(c) => {
                let mut verifiers = storage::verifiers(env);
                verifiers.set(c.verifier.clone(), c.accreditation.clone());
                storage::set_verifiers(env, &verifiers);
                VerifierAccredited {
                    verifier: c.verifier.clone(),
                    kyc: c.accreditation.kyc,
                    kyb: c.accreditation.kyb,
                    max_level: c.accreditation.max_level,
                    home_domain: c.accreditation.home_domain.clone(),
                }
                .publish(env);
            }
            Action::RemoveVerifier(v) => {
                let mut verifiers = storage::verifiers(env);
                verifiers.remove(v.clone());
                storage::set_verifiers(env, &verifiers);
                VerifierRemoved {
                    verifier: v.clone(),
                }
                .publish(env);
            }
            Action::AddAdmin(a) => {
                storage::set_admins(env, &admins_with(env, a)?);
                AdminAdded { admin: a.clone() }.publish(env);
            }
            Action::RemoveAdmin(a) => {
                storage::set_admins(env, &admins_without(env, a)?);
                AdminRemoved { admin: a.clone() }.publish(env);
            }
            Action::Revoke(k) => {
                council_revoke_now(env, k, approver)?;
                storage::set_blocked(env, k, true);
            }
            Action::Unblock(k) => {
                storage::set_blocked(env, k, false);
                IdentityUnblocked {
                    subject: k.subject.clone(),
                    kind: k.kind,
                }
                .publish(env);
            }
            Action::Upgrade(hash) => {
                ContractUpgraded {
                    proposal_id: proposal.id,
                    wasm_hash: hash.clone(),
                    proposer: proposal.proposer.clone(),
                    approver: approver.clone(),
                }
                .publish(env);
                env.deployer()
                    .update_current_contract(ContractExecutable::Wasm(hash.clone()));
            }
        }
        Ok(())
    }

    // ---- Reads ----

    /// True when `subject` holds a valid attestation of `kind` at
    /// `min_level` or above (capped at its verifier's current `max_level`).
    /// This is what treasuries call before accepting funds, and what a
    /// donor's wallet calls before donating. A yes keeps the attestation on
    /// the ledger until it expires.
    pub fn is_verified(env: Env, subject: Address, kind: IdentityKind, min_level: u32) -> bool {
        let key = AttestationKey { subject, kind };
        let Some(a) = storage::attestation(&env, &key) else {
            return false;
        };
        let verifiers = storage::verifiers(&env);
        let yes = effective_level(&a, &verifiers) >= min_level
            && status_of(&env, &a, &verifiers) == IdentityStatus::Verified;
        if yes {
            storage::keep_attestation(&env, &key, a.expires_at);
        }
        yes
    }

    /// Whether the council blocks new attestations of `subject` for `kind`.
    pub fn is_blocked(env: Env, subject: Address, kind: IdentityKind) -> bool {
        storage::is_blocked(&env, &AttestationKey { subject, kind })
    }

    /// Where `subject` stands for `kind`.
    pub fn status(env: Env, subject: Address, kind: IdentityKind) -> IdentityStatus {
        match storage::attestation(&env, &AttestationKey { subject, kind }) {
            Some(a) => status_of(&env, &a, &storage::verifiers(&env)),
            None => IdentityStatus::None,
        }
    }

    /// The latest attestation of `subject` for `kind`, valid or not.
    pub fn attestation(env: Env, subject: Address, kind: IdentityKind) -> Option<Attestation> {
        storage::attestation(&env, &AttestationKey { subject, kind })
    }

    pub fn verifier(env: Env, verifier: Address) -> Option<Accreditation> {
        storage::verifiers(&env).get(verifier)
    }

    pub fn verifiers(env: Env) -> Map<Address, Accreditation> {
        storage::verifiers(&env)
    }

    pub fn admins(env: Env) -> Vec<Address> {
        storage::admins(&env)
    }

    pub fn proposal(env: Env, id: u64) -> Option<Proposal> {
        storage::proposal(&env, id)
    }
}
