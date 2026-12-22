// Opt-in, bounded DEV charter. No generic dispatch, player funds or asset writes.
use super::*;
use admission::Proposal;
pub(super) type Charter = (ActorId, [ActorId; 2], Hash, Hash);
type Hasher = Blake2b<U32>;
const NOTICE: u32 = 6;
const WINDOW: u32 = 100;
const DELIVERY: u32 = 16;
const TERM: u32 = 60;
const GRANT: u8 = 1;
const REVOKE: u8 = 2;
const REPLACE: u8 = 3;
const TECH: u8 = 1;
const WORLD: u8 = 2;
const CONTROLLER: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x96, 0xe7, 0x21, 0x56, 0xd3, 0xaf, 0x4b, 0x8d, 0x0a, 0x00, 0x00, 0x00,
];
const POSITION: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xc5, 0xa4, 0xa8, 0x86, 0xeb, 0xb1, 0xc1, 0x72, 0x01, 0x00, 0x00, 0x00,
];
const PLAN: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xe1, 0xb5, 0x64, 0x28, 0x67, 0x6d, 0x4d, 0x25, 0x03, 0x00, 0x00, 0x00,
];
const ACTIVATE: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xe1, 0xb5, 0x64, 0x28, 0x67, 0x6d, 0x4d, 0x25, 0x00, 0x00, 0x00, 0x00,
];

async fn lookup<T: Decode>(target: ActorId, mut header: Header, arg: impl Encode) -> Option<T> {
    let mut bytes = header.to_vec();
    arg.encode_to(&mut bytes);
    let reply = msg::send_bytes_for_reply(target, bytes, 0, 0)
        .ok()?
        .await
        .ok()?;
    header[14] = 1;
    let mut data = reply.strip_prefix(&header)?;
    let value = Option::<T>::decode(&mut data).ok()?;
    if data.is_empty() { value } else { None }
}
fn dispatch(to: ActorId, header: Header, arg: impl Encode) -> bool {
    let mut data = header.to_vec();
    arg.encode_to(&mut data);
    msg::send_bytes_with_gas(to, data, 10_000_000_000, 0).is_ok()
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
#[path = "governance_tests.rs"]
mod tests;

pub use decisions::Governance;
use motions::{Ballot, Motion};
use offices::Change;
pub use offices::Offices;
pub use review::Review;

fn clean() -> u32 {
    assert_eq!(msg::value(), 0);
    exec::block_height()
}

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
    pub(super) manifest: Hash,
    pub(super) delivery: u32,
    archive: collections::BTreeMap<u64, (Hash, Vec<u8>)>,
    motions: collections::BTreeMap<Hash, Motion>,
    enrollment: collections::BTreeMap<u64, (ActorId, u64, u32, u32)>,
    ballots: collections::BTreeMap<(u8, u32), Ballot>,
    // (motion, successor, stop, exclusive deadline)
    transition: Option<(Hash, ActorId, u32, u32)>,
    sealed: Option<(Hash, ActorId, Hash, u32)>,
}
impl Polity {
    pub(super) fn new(
        (founder, committee, code, bond_code): Charter,
        codes: [Hash; 3],
        members: [ActorId; 2],
        project: ActorId,
        salt: Hash,
    ) -> Self {
        let bond = address(bond_code, salt);
        assert!(code != bond_code && !codes.contains(&bond_code) && bond_code != [0; 32]);
        let candidate =
            admission::initial(members[0], &codes, &[(code, [1; 32], [2, 0], 2)]).unwrap()[0];
        let accounts = [
            founder,
            committee[0],
            committee[1],
            project,
            members[0],
            members[1],
            bond,
            candidate.2,
        ];
        for (i, a) in accounts.iter().enumerate() {
            if (i == 1 || i == 2) && committee == [ActorId::zero(); 2] {
                continue;
            }
            assert!(*a != ActorId::zero() && !accounts[..i].contains(a))
        }
        Self {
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
        }
    }
}
