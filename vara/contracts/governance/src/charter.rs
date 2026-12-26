// Opt-in, bounded DEV charter. No generic dispatch, player funds or asset writes.
use super::*;
type Proposal = (
    Hash,
    Hash,
    ActorId,
    (u32, u32, u32),
    [u64; 2],
    u64,
    bool,
    bool,
);
type Hasher = Blake2b<U32>;
const GRANT: u8 = 1;
const REVOKE: u8 = 2;
const REPLACE: u8 = 3;
const LIMITS: u8 = 4;
const UPDATE_LIMITS: Header = 0x474d0110b81440547b74901d04000000u128.to_be_bytes();

// The 32-byte motion subject holds the exact SCALE preimage, padded with zeros.
// This is distinct from the workshop manifest and cannot target any other call.
fn limit_terms(bytes: Hash) -> Option<(u32, u32, limits::Limits)> {
    let mut input = &bytes[..];
    let row = <(u32, u32, limits::Limits)>::decode(&mut input).ok()?;
    (row.0 != 0 && row.0 < u32::MAX && limits::valid(row.2) && input.iter().all(|&n| n == 0))
        .then_some(row)
}
const TECH: u8 = 1;
const WORLD: u8 = 2;
const CONTROLLER: Header = 0x474d011098e5bb3aefa9846b04000000u128.to_be_bytes();
const POSITION: Header = 0x474d0110f3a1dbff553d6a7401000000u128.to_be_bytes();
const DECISION: Header = 0x474d011061671a72810b729400000000u128.to_be_bytes();
const PLAN: Header = 0x474d011061671a72810b729402000000u128.to_be_bytes();
const SCHEDULE_BURN: Header = 0x474d0110c4fc9bd6c38af7bc05000000u128.to_be_bytes();
const CANCEL_BURN: Header = 0x474d0110c4fc9bd6c38af7bc01000000u128.to_be_bytes();
const SCHEDULE_RULES: Header = 0x474d011056027076b66de82707000000u128.to_be_bytes();
const SET_WINDOWS: Header = 0x474d0110381eab30643fa67704000000u128.to_be_bytes();

async fn lookup<T: Decode>(target: ActorId, header: Header, arg: impl Encode) -> Option<T> {
    calls::ask(target, header, 2, arg).await?
}
fn dispatch(to: ActorId, header: Header, arg: impl Encode) -> bool {
    let mut data = header.to_vec();
    arg.encode_to(&mut data);
    msg::send_bytes_with_gas(to, data, 30_000_000_000, 0).is_ok()
}

#[path = "decisions.rs"]
mod decisions;
#[path = "motions.rs"]
mod motions;
#[path = "offices.rs"]
mod offices;
#[path = "review.rs"]
mod review;
#[cfg(test)]
#[path = "tests.rs"]
mod tests;

pub use decisions::Governance;
use motions::{Ballot, Motion};
use offices::Change;
pub use offices::Offices;
pub use review::Review;

pub(super) struct Polity {
    founder: ActorId,
    committee: [ActorId; 2],
    bond: ActorId,
    tech: ActorId,
    leader: ActorId,
    leader_epoch: u32,
    pending: [Option<u64>; 2],
    changes: collections::BTreeMap<u64, Change>,
    epoch: u32,
    stage: u8,
    candidate: Proposal,
    revoked: bool,
    last: Hash,
    pub(super) manifest: Hash,
    pub(super) delivery: u32,
    archive: collections::BTreeMap<u64, (Hash, Vec<u8>)>,
    motions: collections::BTreeMap<Hash, Motion>,
    enrollment: collections::BTreeMap<u64, (ActorId, u64, u32, u32)>,
    ballots: collections::BTreeMap<(u8, u32), Ballot>,
    // (motion, successor, stop, exclusive deadline)
    transition: Option<(Hash, ActorId, u32, u32)>,
    sealed: Option<(Hash, ActorId, Hash, u32)>,
    // (notice, window, delivery, term) from genesis Spec
    pub(super) timing: (u32, u32, u32, u32),
}
impl Polity {
    pub(super) fn new(
        founder: ActorId,
        committee: [ActorId; 2],
        bond: ActorId,
        workshop: ActorId,
        code: Hash,
        salt: Hash,
        timing: (u32, u32, u32, u32),
    ) -> Self {
        assert!(
            committee == [ActorId::zero(); 2]
                || (committee[0] != committee[1] && !committee.contains(&ActorId::zero()))
        );
        let candidate = (code, salt, workshop, (10, 1, 1), [2, 0], 2, true, false);
        Self {
            revoked: false,
            last: [0; 32],
            founder,
            committee,
            bond,
            tech: founder,
            leader: founder,
            leader_epoch: 1,
            pending: [None; 2],
            changes: Default::default(),
            epoch: 1,
            stage: 1,
            candidate,
            manifest: [0; 32],
            archive: Default::default(),
            delivery: 0,
            motions: Default::default(),
            enrollment: Default::default(),
            ballots: Default::default(),
            transition: None,
            sealed: None,
            timing,
        }
    }
    pub(super) fn notice_blocks(&self) -> u32 {
        self.timing.0
    }
    pub(super) fn window_blocks(&self) -> u32 {
        self.timing.1
    }
    pub(super) fn delivery_blocks(&self) -> u32 {
        self.timing.2
    }
    pub(super) fn term_blocks(&self) -> u32 {
        self.timing.3
    }
}
