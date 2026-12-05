use soroban_sdk::{contracterror, contracttype, Address, BytesN, String};
use truway_common::identity::IdentityKind;

/// Longest an attestation may last before the subject must be verified again:
/// two years, the usual renewal period for customer due diligence.
pub const MAX_VALIDITY_SECS: u64 = 2 * 365 * 24 * 60 * 60;

/// What an accredited verifier may attest.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Accreditation {
    /// May verify natural persons.
    pub kyc: bool,
    /// May verify organisations.
    pub kyb: bool,
    /// Highest level it may attest (`LEVEL_BASIC` or `LEVEL_ENHANCED`).
    pub max_level: u32,
    /// Domain whose `stellar.toml` (SEP-1) lists its `KYC_SERVER` (SEP-12)
    /// and `WEB_AUTH_ENDPOINT` (SEP-10), e.g. `kyc.example.org`.
    pub home_domain: String,
}

impl Accreditation {
    pub fn allows(&self, kind: IdentityKind) -> bool {
        match kind {
            IdentityKind::Kyc => self.kyc,
            IdentityKind::Kyb => self.kyb,
        }
    }
}

/// What a verifier asserts about a subject once its SEP-12 review is
/// `ACCEPTED`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    pub kind: IdentityKind,
    pub level: u32,
    /// Hash that ties the subject to its real-world identifier without
    /// revealing it. KYB: `sha256("kyb:<country>:<registration number>")`,
    /// public on purpose so anyone can check a foundation's tax id. KYC:
    /// `hmac-sha256(verifier key, "kyc:<country>:<id type>:<id number>")`,
    /// which only the verifier can link back to a person.
    pub subject_ref: BytesN<32>,
    /// SHA-256 of the verifier's record of the review (fields, document
    /// hashes, decision, salt), which it shows auditors on request.
    pub evidence_hash: BytesN<32>,
    /// Ledger timestamp after which the attestation is no longer valid.
    pub expires_at: u64,
}

/// The current attestation of one subject for one kind.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub kind: IdentityKind,
    pub level: u32,
    pub verifier: Address,
    pub subject_ref: BytesN<32>,
    pub evidence_hash: BytesN<32>,
    pub issued_at: u64,
    pub expires_at: u64,
    /// 0 while active; otherwise when it was revoked.
    pub revoked_at: u64,
    /// The council revoked it (and blocked the subject), rather than its own
    /// verifier.
    pub revoked_by_council: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AttestationKey {
    pub subject: Address,
    pub kind: IdentityKind,
}

/// Where a subject stands, roughly the SEP-12 `status` as seen on the ledger.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum IdentityStatus {
    /// Never attested (SEP-12: `NEEDS_INFO`, `PROCESSING` or `REJECTED`,
    /// which stay off the ledger).
    None,
    /// Attested and valid (SEP-12: `ACCEPTED`).
    Verified,
    /// Attested, but past `expires_at`: must be verified again.
    Expired,
    /// Revoked by its verifier or by the council.
    Revoked,
    /// Its verifier lost the accreditation for this kind.
    VerifierRemoved,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifierChange {
    pub verifier: Address,
    pub accreditation: Accreditation,
}

/// Every change to the council or to the verifiers goes through a proposal
/// that a second admin approves.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Action {
    /// Accredits a verifier, or changes its accreditation.
    AccreditVerifier(VerifierChange),
    RemoveVerifier(Address),
    AddAdmin(Address),
    RemoveAdmin(Address),
    /// Revokes an attestation, e.g. when its verifier is gone or a fraud is
    /// found after the fact. The subject is also blocked: no verifier can
    /// attest it again for that kind until the council unblocks it.
    Revoke(AttestationKey),
    /// Lifts the block a council `Revoke` left, so verifiers may attest the
    /// subject again. Does not restore the revoked attestation.
    Unblock(AttestationKey),
    Upgrade(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalStatus {
    Pending,
    Executed,
    Rejected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub id: u64,
    pub proposer: Address,
    pub action: Action,
    pub status: ProposalStatus,
    pub decided_by: Option<Address>,
    pub created_at: u64,
    pub decided_at: u64,
}

/// Error codes are part of the public interface: never renumber them.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The caller is not an admin, or not an accredited verifier.
    Unauthorized = 1,
    /// An admin cannot approve their own proposal.
    SelfApproval = 2,
    NotFound = 3,
    /// The proposal was already decided, or the attestation already revoked.
    InvalidState = 4,
    /// The council would have fewer than two admins, so no proposal could
    /// pass again. Also raised at construction.
    QuorumLost = 5,
    /// Admins live in instance storage, so their number is capped.
    TooManyAdmins = 6,
    /// Verifiers live in instance storage, so their number is capped.
    TooManyVerifiers = 7,
    /// The verifier is not accredited for this kind of identity.
    KindNotAccredited = 8,
    /// Level outside `1..=max_level` of the verifier (or of the standard).
    InvalidLevel = 9,
    /// Expiry in the past, or further than `MAX_VALIDITY_SECS` ahead.
    InvalidExpiry = 10,
    /// `subject_ref` and `evidence_hash` must not be zero.
    EvidenceRequired = 11,
    /// A verifier cannot attest its own address.
    SelfAttestation = 12,
    /// An accreditation must allow at least one kind.
    InvalidAccreditation = 13,
    /// The council revoked this subject for this kind: only the council can
    /// allow a new attestation (`Unblock`).
    BlockedByCouncil = 14,
    /// Another verifier revoked this subject's attestation, and it has not
    /// expired: only that verifier attests it again, unless the council takes
    /// the case over (`Revoke`, then `Unblock`).
    RevokedByAnotherVerifier = 15,
}
