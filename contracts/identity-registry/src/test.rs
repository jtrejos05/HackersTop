extern crate std;

use crate::{
    Accreditation, Action, AttestationKey, Claim, DataKey, Error, IdentityAttested, IdentityKind,
    IdentityRegistry, IdentityRegistryClient, IdentityRevoked, IdentityStatus, IdentityUnblocked,
    ProposalStatus, VerifierChange, LEVEL_BASIC, LEVEL_ENHANCED, MAX_ADMINS, MAX_VALIDITY_SECS,
    MAX_VERIFIERS,
};
use soroban_sdk::testutils::storage::Persistent as _;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{symbol_short, vec, xdr, Address, BytesN, Env, Event, String, Vec};
use truway_common::ttl::{DAY_IN_LEDGERS, SECS_PER_LEDGER};

const DAY: u64 = 24 * 60 * 60;
const NOW: u64 = 1_800_000_000;

struct Ctx {
    env: Env,
    client: IdentityRegistryClient<'static>,
    alice: Address,
    bob: Address,
    /// A KYC/KYB provider running a SEP-12 server.
    verifier: Address,
    donor: Address,
    /// The treasury contract of a foundation.
    foundation: Address,
}

fn h(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn accreditation(env: &Env, kyc: bool, kyb: bool, max_level: u32) -> Accreditation {
    Accreditation {
        kyc,
        kyb,
        max_level,
        home_domain: String::from_str(env, "kyc.example.org"),
    }
}

fn claim(env: &Env, kind: IdentityKind, level: u32) -> Claim {
    Claim {
        kind,
        level,
        subject_ref: h(env, 7),
        evidence_hash: h(env, 8),
        expires_at: NOW + 365 * DAY,
    }
}

fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let contract_id = env.register(IdentityRegistry, (vec![&env, alice.clone(), bob.clone()],));
    let client = IdentityRegistryClient::new(&env, &contract_id);
    let c = Ctx {
        verifier: Address::generate(&env),
        donor: Address::generate(&env),
        foundation: Address::generate(&env),
        env,
        client,
        alice,
        bob,
    };
    accredit(
        &c,
        &c.verifier,
        accreditation(&c.env, true, true, LEVEL_ENHANCED),
    );
    c
}

/// Passes a council proposal: Alice proposes, Bob approves.
fn pass(c: &Ctx, action: &Action) -> u64 {
    let pid = c.client.propose(&c.alice, action);
    c.client.approve(&c.bob, &pid);
    pid
}

fn accredit(c: &Ctx, verifier: &Address, accreditation: Accreditation) {
    pass(
        c,
        &Action::AccreditVerifier(VerifierChange {
            verifier: verifier.clone(),
            accreditation,
        }),
    );
}

// ---- Construction and council ----

#[test]
fn constructor_sets_the_council_and_no_verifier() {
    let env = Env::default();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let id = env.register(IdentityRegistry, (vec![&env, a.clone(), b.clone()],));
    let client = IdentityRegistryClient::new(&env, &id);
    assert_eq!(client.admins(), vec![&env, a, b]);
    assert!(client.verifiers().is_empty());
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn constructor_needs_two_distinct_admins() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(IdentityRegistry, (vec![&env, a.clone(), a],));
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn constructor_caps_the_council() {
    let env = Env::default();
    let mut admins = Vec::new(&env);
    for _ in 0..=MAX_ADMINS {
        admins.push_back(Address::generate(&env));
    }
    env.register(IdentityRegistry, (admins,));
}

#[test]
fn only_admins_propose_and_never_approve_their_own() {
    let c = setup();
    let action = Action::RemoveVerifier(c.verifier.clone());
    assert_eq!(
        c.client.try_propose(&c.verifier, &action),
        Err(Ok(Error::Unauthorized))
    );
    let pid = c.client.propose(&c.alice, &action);
    assert_eq!(
        c.client.try_approve(&c.alice, &pid),
        Err(Ok(Error::SelfApproval))
    );
    assert_eq!(
        c.client.try_approve(&c.verifier, &pid),
        Err(Ok(Error::Unauthorized))
    );
    c.client.approve(&c.bob, &pid);
    assert_eq!(
        c.client.try_approve(&c.bob, &pid),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(c.client.verifier(&c.verifier), None);
}

#[test]
fn the_council_never_drops_below_two_admins() {
    let c = setup();
    assert_eq!(
        c.client
            .try_propose(&c.alice, &Action::RemoveAdmin(c.bob.clone())),
        Err(Ok(Error::QuorumLost))
    );
    let carol = Address::generate(&c.env);
    pass(&c, &Action::AddAdmin(carol.clone()));
    assert_eq!(
        c.client
            .try_propose(&c.alice, &Action::AddAdmin(carol.clone())),
        Err(Ok(Error::InvalidState))
    );
    pass(&c, &Action::RemoveAdmin(carol.clone()));
    assert_eq!(c.client.admins().len(), 2);
}

#[test]
fn a_rejected_proposal_is_never_executed() {
    let c = setup();
    let pid = c
        .client
        .propose(&c.alice, &Action::RemoveVerifier(c.verifier.clone()));
    c.client.reject(&c.bob, &pid);
    assert_eq!(
        c.client.try_approve(&c.bob, &pid),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.client.proposal(&pid).unwrap().status,
        ProposalStatus::Rejected
    );
    assert!(c.client.verifier(&c.verifier).is_some());
}

// ---- Accreditation ----

#[test]
fn accreditation_must_be_meaningful() {
    let c = setup();
    let other = Address::generate(&c.env);
    let change = |a: Accreditation| {
        Action::AccreditVerifier(VerifierChange {
            verifier: other.clone(),
            accreditation: a,
        })
    };
    assert_eq!(
        c.client
            .try_propose(&c.alice, &change(accreditation(&c.env, false, false, 1))),
        Err(Ok(Error::InvalidAccreditation))
    );
    assert_eq!(
        c.client
            .try_propose(&c.alice, &change(accreditation(&c.env, true, false, 0))),
        Err(Ok(Error::InvalidLevel))
    );
    assert_eq!(
        c.client
            .try_propose(&c.alice, &change(accreditation(&c.env, true, false, 3))),
        Err(Ok(Error::InvalidLevel))
    );
}

#[test]
fn verifiers_are_capped() {
    let c = setup();
    for _ in 1..MAX_VERIFIERS {
        accredit(
            &c,
            &Address::generate(&c.env),
            accreditation(&c.env, true, false, 1),
        );
    }
    let extra = Action::AccreditVerifier(VerifierChange {
        verifier: Address::generate(&c.env),
        accreditation: accreditation(&c.env, true, false, 1),
    });
    assert_eq!(
        c.client.try_propose(&c.alice, &extra),
        Err(Ok(Error::TooManyVerifiers))
    );
}

// ---- Attesting ----

#[test]
fn a_verified_donor_and_a_verified_foundation() {
    let c = setup();
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::None
    );

    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    c.client.attest(
        &c.verifier,
        &c.foundation,
        &claim(&c.env, IdentityKind::Kyb, LEVEL_ENHANCED),
    );
    assert_eq!(c.env.auths()[0].0, c.verifier);

    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    // A basic attestation does not meet an enhanced requirement.
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_ENHANCED));
    // KYC and KYB are separate: the donor is not a verified organisation.
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyb, &LEVEL_BASIC));
    assert!(c
        .client
        .is_verified(&c.foundation, &IdentityKind::Kyb, &LEVEL_ENHANCED));

    let a = c
        .client
        .attestation(&c.foundation, &IdentityKind::Kyb)
        .unwrap();
    assert_eq!(a.verifier, c.verifier);
    assert_eq!(a.subject_ref, h(&c.env, 7));
    assert_eq!(a.issued_at, NOW);
}

#[test]
fn only_an_accredited_verifier_attests_within_its_scope() {
    let c = setup();
    let stranger = Address::generate(&c.env);
    let kyc = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    assert_eq!(
        c.client.try_attest(&stranger, &c.donor, &kyc),
        Err(Ok(Error::Unauthorized))
    );
    // An admin is not a verifier.
    assert_eq!(
        c.client.try_attest(&c.alice, &c.donor, &kyc),
        Err(Ok(Error::Unauthorized))
    );

    let kyc_only = Address::generate(&c.env);
    accredit(
        &c,
        &kyc_only,
        accreditation(&c.env, true, false, LEVEL_BASIC),
    );
    assert_eq!(
        c.client.try_attest(
            &kyc_only,
            &c.foundation,
            &claim(&c.env, IdentityKind::Kyb, LEVEL_BASIC)
        ),
        Err(Ok(Error::KindNotAccredited))
    );
    assert_eq!(
        c.client.try_attest(
            &kyc_only,
            &c.donor,
            &claim(&c.env, IdentityKind::Kyc, LEVEL_ENHANCED)
        ),
        Err(Ok(Error::InvalidLevel))
    );
    assert_eq!(
        c.client
            .try_attest(&kyc_only, &c.donor, &claim(&c.env, IdentityKind::Kyc, 0)),
        Err(Ok(Error::InvalidLevel))
    );
    assert_eq!(
        c.client.try_attest(&kyc_only, &kyc_only, &kyc),
        Err(Ok(Error::SelfAttestation))
    );
}

#[test]
fn an_attestation_needs_evidence_and_a_bounded_expiry() {
    let c = setup();
    let mut x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    x.evidence_hash = BytesN::from_array(&c.env, &[0; 32]);
    assert_eq!(
        c.client.try_attest(&c.verifier, &c.donor, &x),
        Err(Ok(Error::EvidenceRequired))
    );
    let mut x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    x.subject_ref = BytesN::from_array(&c.env, &[0; 32]);
    assert_eq!(
        c.client.try_attest(&c.verifier, &c.donor, &x),
        Err(Ok(Error::EvidenceRequired))
    );
    let mut x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    x.expires_at = NOW;
    assert_eq!(
        c.client.try_attest(&c.verifier, &c.donor, &x),
        Err(Ok(Error::InvalidExpiry))
    );
    x.expires_at = NOW + MAX_VALIDITY_SECS + 1;
    assert_eq!(
        c.client.try_attest(&c.verifier, &c.donor, &x),
        Err(Ok(Error::InvalidExpiry))
    );
    x.expires_at = NOW + MAX_VALIDITY_SECS;
    c.client.attest(&c.verifier, &c.donor, &x);
}

#[test]
fn an_attestation_expires() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    c.env.ledger().set_timestamp(NOW + 365 * DAY);
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Expired
    );
    // Verified again: the new attestation replaces the old one.
    let mut renewed = claim(&c.env, IdentityKind::Kyc, LEVEL_ENHANCED);
    renewed.expires_at = NOW + 2 * 365 * DAY;
    c.client.attest(&c.verifier, &c.donor, &renewed);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_ENHANCED));
}

#[test]
fn a_donor_stays_verified_until_the_expiry_second() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    c.env.ledger().set_timestamp(x.expires_at - 1);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    // `expires_at` is the first second the attestation no longer counts.
    c.env.ledger().set_timestamp(x.expires_at);
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Expired
    );
}

// ---- Revoking ----

#[test]
fn the_issuing_verifier_revokes_its_attestation() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    let other = Address::generate(&c.env);
    accredit(&c, &other, accreditation(&c.env, true, true, LEVEL_BASIC));
    assert_eq!(
        c.client.try_revoke(
            &other,
            &c.donor,
            &IdentityKind::Kyc,
            &symbol_short!("fraud")
        ),
        Err(Ok(Error::Unauthorized))
    );
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("erased"),
    );
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Revoked
    );
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.try_revoke(
            &c.verifier,
            &c.donor,
            &IdentityKind::Kyc,
            &symbol_short!("erased")
        ),
        Err(Ok(Error::InvalidState))
    );
    assert_eq!(
        c.client.try_revoke(
            &c.verifier,
            &c.foundation,
            &IdentityKind::Kyb,
            &symbol_short!("fraud")
        ),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn a_revoked_donor_is_verified_again_only_by_a_new_attestation() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("docs_exp"),
    );
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));

    // The donor renews their documents and passes a new SEP-12 review.
    c.env.ledger().set_timestamp(NOW + DAY);
    let mut renewed = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    renewed.evidence_hash = h(&c.env, 9);
    renewed.expires_at = NOW + DAY + 365 * DAY;
    c.client.attest(&c.verifier, &c.donor, &renewed);

    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    let a = c.client.attestation(&c.donor, &IdentityKind::Kyc).unwrap();
    assert_eq!(a.revoked_at, 0);
    assert_eq!(a.issued_at, NOW + DAY);
    assert_eq!(a.evidence_hash, h(&c.env, 9));
}

#[test]
fn revoking_kyc_leaves_the_kyb_of_the_same_address() {
    let c = setup();
    // A company that donates holds both a KYC and a KYB attestation.
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyb, LEVEL_BASIC),
    );
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("fraud"),
    );
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Revoked
    );
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyb, &LEVEL_BASIC));
}

#[test]
fn the_council_revokes_any_attestation() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.foundation,
        &claim(&c.env, IdentityKind::Kyb, LEVEL_BASIC),
    );
    pass(
        &c,
        &Action::Revoke(AttestationKey {
            subject: c.foundation.clone(),
            kind: IdentityKind::Kyb,
        }),
    );
    assert_eq!(
        c.client.status(&c.foundation, &IdentityKind::Kyb),
        IdentityStatus::Revoked
    );
    assert_eq!(
        c.client.try_propose(
            &c.alice,
            &Action::Revoke(AttestationKey {
                subject: c.foundation.clone(),
                kind: IdentityKind::Kyb,
            })
        ),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn a_council_revocation_blocks_new_attestations_until_unblocked() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    let key = AttestationKey {
        subject: c.donor.clone(),
        kind: IdentityKind::Kyc,
    };
    pass(&c, &Action::Revoke(key.clone()));
    assert!(c.client.is_blocked(&c.donor, &IdentityKind::Kyc));

    // Neither the same verifier nor another one can verify the donor again.
    let other = Address::generate(&c.env);
    accredit(&c, &other, accreditation(&c.env, true, false, LEVEL_BASIC));
    for v in [&c.verifier, &other] {
        assert_eq!(
            c.client.try_attest(v, &c.donor, &x),
            Err(Ok(Error::BlockedByCouncil))
        );
    }
    // The block is per kind: the KYB of the same address is not affected.
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyb, LEVEL_BASIC),
    );

    // Only the council lifts it, and only once.
    pass(&c, &Action::Unblock(key.clone()));
    let addr = c.client.address.clone();
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events.events()[0],
        IdentityUnblocked {
            subject: c.donor.clone(),
            kind: IdentityKind::Kyc,
        }
        .to_xdr(&c.env, &addr)
    );
    assert!(!c.client.is_blocked(&c.donor, &IdentityKind::Kyc));
    assert_eq!(
        c.client.try_propose(&c.alice, &Action::Unblock(key)),
        Err(Ok(Error::NotFound))
    );
    // Unblocking does not restore the old attestation: a new one is needed.
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Revoked
    );
    c.client.attest(&other, &c.donor, &x);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
}

#[test]
fn a_verifier_revocation_does_not_block() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("docs_exp"),
    );
    assert!(!c.client.is_blocked(&c.donor, &IdentityKind::Kyc));
    c.client.attest(&c.verifier, &c.donor, &x);
}

#[test]
fn another_verifier_cannot_undo_a_revocation() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("fraud"),
    );

    // A second verifier, maybe less careful, cannot verify the donor again.
    let other = Address::generate(&c.env);
    accredit(&c, &other, accreditation(&c.env, true, false, LEVEL_BASIC));
    assert_eq!(
        c.client.try_attest(&other, &c.donor, &x),
        Err(Ok(Error::RevokedByAnotherVerifier))
    );
    assert_eq!(
        c.client.status(&c.donor, &IdentityKind::Kyc),
        IdentityStatus::Revoked
    );

    // The verifier that revoked can, after a new review.
    c.client.attest(&c.verifier, &c.donor, &x);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));

    // An active attestation stays open to renewal by any verifier.
    c.client.attest(&other, &c.donor, &x);
    let a = c.client.attestation(&c.donor, &IdentityKind::Kyc).unwrap();
    assert_eq!(a.verifier, other);
}

#[test]
fn a_revocation_binds_other_verifiers_until_it_would_have_expired() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("docs_exp"),
    );
    let other = Address::generate(&c.env);
    accredit(&c, &other, accreditation(&c.env, true, false, LEVEL_BASIC));

    c.env.ledger().set_timestamp(x.expires_at);
    let mut fresh = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    fresh.expires_at = x.expires_at + 365 * DAY;
    c.client.attest(&other, &c.donor, &fresh);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
}

#[test]
fn the_council_can_take_over_a_verifier_revocation() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("docs_exp"),
    );
    let key = AttestationKey {
        subject: c.donor.clone(),
        kind: IdentityKind::Kyc,
    };
    let revoked_at = c
        .client
        .attestation(&c.donor, &IdentityKind::Kyc)
        .unwrap()
        .revoked_at;

    // The council reviews the case: its revocation blocks the subject...
    pass(&c, &Action::Revoke(key.clone()));
    let a = c.client.attestation(&c.donor, &IdentityKind::Kyc).unwrap();
    assert!(a.revoked_by_council);
    assert_eq!(
        a.revoked_at, revoked_at,
        "the original revocation time is kept"
    );
    assert!(c.client.is_blocked(&c.donor, &IdentityKind::Kyc));
    assert_eq!(
        c.client.try_propose(&c.alice, &Action::Revoke(key.clone())),
        Err(Ok(Error::InvalidState))
    );

    // ...and unblocking releases it to any verifier.
    pass(&c, &Action::Unblock(key));
    let other = Address::generate(&c.env);
    accredit(&c, &other, accreditation(&c.env, true, false, LEVEL_BASIC));
    c.client.attest(&other, &c.donor, &x);
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
}

#[test]
fn lowering_a_verifier_level_lowers_what_it_attested() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_ENHANCED),
    );
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_ENHANCED));

    accredit(
        &c,
        &c.verifier,
        accreditation(&c.env, true, true, LEVEL_BASIC),
    );
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_ENHANCED));
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));

    // Raised again, the attestation counts at its own level once more.
    accredit(
        &c,
        &c.verifier,
        accreditation(&c.env, true, true, LEVEL_ENHANCED),
    );
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_ENHANCED));
}

#[test]
fn an_attestation_stays_on_the_ledger_until_it_expires() {
    let c = setup();
    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    let key = DataKey::Attestation(AttestationKey {
        subject: c.donor.clone(),
        kind: IdentityKind::Kyc,
    });
    let addr = c.client.address.clone();
    let ttl = || {
        c.env
            .as_contract(&addr, || c.env.storage().persistent().get_ttl(&key))
    };
    let max = c.env.as_contract(&addr, || c.env.storage().max_ttl());
    let lifetime = ((x.expires_at - NOW) / SECS_PER_LEDGER) as u32;
    assert!(
        ttl() >= lifetime.min(max - 1),
        "ttl {} < {}",
        ttl(),
        lifetime
    );

    // A yes from is_verified tops it up once it has run low.
    let before = ttl();
    let days = 60;
    c.env.ledger().with_mut(|l| {
        l.sequence_number += days * DAY_IN_LEDGERS;
        l.timestamp += u64::from(days * DAY_IN_LEDGERS) * SECS_PER_LEDGER;
    });
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert!(ttl() >= before - days * DAY_IN_LEDGERS);
    let left = ((x.expires_at - c.env.ledger().timestamp()) / SECS_PER_LEDGER) as u32;
    assert!(ttl() >= left.min(max - 1));
}

#[test]
fn removing_a_verifier_voids_its_attestations() {
    let c = setup();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    c.client.attest(
        &c.verifier,
        &c.foundation,
        &claim(&c.env, IdentityKind::Kyb, LEVEL_BASIC),
    );
    // Narrowing the accreditation to KYC voids only its KYB attestations.
    accredit(
        &c,
        &c.verifier,
        accreditation(&c.env, true, false, LEVEL_ENHANCED),
    );
    assert!(c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.status(&c.foundation, &IdentityKind::Kyb),
        IdentityStatus::VerifierRemoved
    );

    pass(&c, &Action::RemoveVerifier(c.verifier.clone()));
    assert!(!c
        .client
        .is_verified(&c.donor, &IdentityKind::Kyc, &LEVEL_BASIC));
    assert_eq!(
        c.client.try_attest(
            &c.verifier,
            &c.donor,
            &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC)
        ),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        c.client
            .try_propose(&c.alice, &Action::RemoveVerifier(c.verifier.clone())),
        Err(Ok(Error::NotFound))
    );
}

// ---- Events (docs/identity.md, section 5) ----

fn shape(event: &xdr::ContractEvent) -> (std::string::String, std::vec::Vec<std::string::String>) {
    let xdr::ContractEventBody::V0(body) = &event.body;
    let name = match &body.topics[0] {
        xdr::ScVal::Symbol(s) => s.0.to_utf8_string_lossy(),
        other => panic!("first topic is not a symbol: {other:?}"),
    };
    let fields = match &body.data {
        xdr::ScVal::Map(Some(map)) => map
            .iter()
            .map(|e| match &e.key {
                xdr::ScVal::Symbol(s) => s.0.to_utf8_string_lossy(),
                other => panic!("data key is not a symbol: {other:?}"),
            })
            .collect(),
        other => panic!("data is not a map: {other:?}"),
    };
    (name, fields)
}

fn assert_shape(event: &xdr::ContractEvent, name: &str, fields: &[&str]) {
    let (got_name, mut got) = shape(event);
    let mut want: std::vec::Vec<std::string::String> = fields.iter().map(|f| (*f).into()).collect();
    got.sort();
    want.sort();
    assert_eq!(got_name, name);
    assert_eq!(got, want, "data fields of {name}");
}

#[test]
fn events_follow_the_spec() {
    let c = setup();
    let addr = c.client.address.clone();

    let x = claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC);
    c.client.attest(&c.verifier, &c.donor, &x);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events,
        [IdentityAttested {
            subject: c.donor.clone(),
            kind: IdentityKind::Kyc,
            level: LEVEL_BASIC,
            verifier: c.verifier.clone(),
            subject_ref: x.subject_ref.clone(),
            evidence_hash: x.evidence_hash.clone(),
            expires_at: x.expires_at,
        }
        .to_xdr(&c.env, &addr)]
    );

    c.client.revoke(
        &c.verifier,
        &c.donor,
        &IdentityKind::Kyc,
        &symbol_short!("fraud"),
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(
        events,
        [IdentityRevoked {
            subject: c.donor.clone(),
            kind: IdentityKind::Kyc,
            revoked_by: c.verifier.clone(),
            reason: symbol_short!("fraud"),
        }
        .to_xdr(&c.env, &addr)]
    );

    let v = Address::generate(&c.env);
    let pid = c.client.propose(
        &c.alice,
        &Action::AccreditVerifier(VerifierChange {
            verifier: v.clone(),
            accreditation: accreditation(&c.env, false, true, 1),
        }),
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(
        &events.events()[0],
        "proposal_created",
        &["proposer", "kind"],
    );
    c.client.approve(&c.bob, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(
        &events.events()[0],
        "verifier_accredited",
        &["kyc", "kyb", "max_level", "home_domain"],
    );
    assert_shape(
        &events.events()[1],
        "proposal_executed",
        &["kind", "proposer", "approver"],
    );

    pass(&c, &Action::RemoveVerifier(v));
    let events = c.env.events().all().filter_by_contract(&addr);
    let (name, fields) = shape(&events.events()[0]);
    assert_eq!(name, "verifier_removed");
    assert!(fields.is_empty());

    let carol = Address::generate(&c.env);
    pass(&c, &Action::AddAdmin(carol.clone()));
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(shape(&events.events()[0]).0, "admin_added");
    pass(&c, &Action::RemoveAdmin(carol));
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_eq!(shape(&events.events()[0]).0, "admin_removed");

    let pid = c.client.propose(&c.alice, &Action::Upgrade(h(&c.env, 9)));
    c.client.reject(&c.bob, &pid);
    let events = c.env.events().all().filter_by_contract(&addr);
    assert_shape(&events.events()[0], "proposal_rejected", &["rejected_by"]);
}

#[test]
fn no_event_carries_personal_data() {
    // Every field of identity_attested is an address, a hash, a number or
    // the kind: there is no field where a name or id number could go.
    let c = setup();
    let addr = c.client.address.clone();
    c.client.attest(
        &c.verifier,
        &c.donor,
        &claim(&c.env, IdentityKind::Kyc, LEVEL_BASIC),
    );
    let events = c.env.events().all().filter_by_contract(&addr);
    let xdr::ContractEventBody::V0(body) = &events.events()[0].body;
    let xdr::ScVal::Map(Some(map)) = &body.data else {
        panic!("data is not a map")
    };
    for e in map.iter() {
        assert!(
            matches!(
                e.val,
                xdr::ScVal::Address(_)
                    | xdr::ScVal::Bytes(_)
                    | xdr::ScVal::U32(_)
                    | xdr::ScVal::U64(_)
                    | xdr::ScVal::Vec(_)
            ),
            "unexpected value {:?}",
            e.val
        );
    }
}
