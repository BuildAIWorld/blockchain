#![cfg_attr(target_arch = "wasm32", no_std)]
mod admission;
mod governance;
pub use governance::{Governance, Offices, Review};
#[path = "../../../shared/coordinates.rs"]
mod coordinates;
pub use admission::Admission;
mod sky;
mod spatial;
use blake2::{Blake2b, Digest, digest::typenum::U32};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
pub use sky::WorldSky;
pub use spatial::WorldGrid;

type Hash = [u8; 32];
type Header = [u8; 16];
// Gear 2.2.1 ActorIdExt::generate_from_user, restricted to a 32-byte deployment salt.
// This binds code and address. Constructor arguments require separate attestations.
fn address(code: Hash, salt: Hash) -> ActorId {
    let bytes: [u8; 32] = Blake2b::<U32>::new()
        .chain_update(b"program_from_user")
        .chain_update(code)
        .chain_update(salt)
        .finalize()
        .into();
    ActorId::new(bytes)
}

#[derive(Default)]
struct Proofs {
    ledger: Option<(Header, Header)>,
    birth: Option<(Header, Header)>,
    since: u32,
    // Audit metadata only. Calendar phase and authorization depend only on height.
    activation_timestamp_ms: u64,
}
impl Proofs {
    fn record(&mut self, ledger: bool, enroll: Header, callback: Header) -> bool {
        if enroll == [0; 16] || callback == [0; 16] {
            return false;
        }
        let (slot, other) = if ledger {
            (&mut self.ledger, self.birth)
        } else {
            (&mut self.birth, self.ledger)
        };
        if other.is_some_and(|o| o.0 != enroll) {
            return false;
        }
        let proof = (enroll, callback);
        if let Some(old) = slot {
            return *old == proof;
        }
        *slot = Some(proof);
        true
    }
    fn grant(&mut self, height: u32, timestamp: u64) -> Option<[Header; 2]> {
        let callbacks = [self.ledger?.1, self.birth?.1];
        if self.since == 0 {
            if height == 0 {
                return None;
            }
            self.since = height;
            self.activation_timestamp_ms = timestamp;
        }
        Some(callbacks)
    }
}
pub struct WorldRegistry {
    network: Hash,
    members: [ActorId; 2],
    codes: [Hash; 2],
    project: ActorId,
    roles: (ActorId, ActorId),
    bootstrap: Vec<admission::Entry>,
    issuers: cell::RefCell<collections::BTreeSet<ActorId>>,
    proposals: cell::RefCell<Vec<admission::Proposal>>,
    proofs: cell::RefCell<Proofs>,
    polity: cell::RefCell<Option<governance::Polity>>,
}
#[program]
impl WorldRegistry {
    pub fn new(
        network: [u8; 32],
        nonce: [u8; 32],
        codes: [[u8; 32]; 3],
        project: ActorId,
        roles: (ActorId, ActorId),
        bootstrap: Vec<([u8; 32], [u8; 32], [u64; 2], u64)>,
        charter: Option<(ActorId, [ActorId; 2], [u8; 32], [u8; 32])>,
    ) -> Self {
        assert_eq!(msg::value(), 0);
        assert_ne!(network, [0; 32]);
        assert_ne!(project, ActorId::zero());
        let [ledger, birth, root] = codes;
        assert!(!codes.contains(&[0; 32]) && ledger != birth && ledger != root && birth != root);
        // Gear addresses alone do not commit constructor arguments. Bind the
        // complete list, payment destination and authority mode into the salt.
        assert!(bootstrap.len() <= 32 && (bootstrap.is_empty() || roles == Default::default()));
        let salt =
            admission::world_salt(nonce, network, codes, project, roles, &bootstrap, charter);
        assert_eq!(address(root, salt), exec::program_id());
        let members = [address(ledger, salt), address(birth, salt)];
        for who in [project, roles.0, roles.1] {
            assert!(!members.contains(&who) && who != exec::program_id())
        }
        let polity = charter.map(|config| {
            assert!(roles == Default::default() && bootstrap.is_empty());
            governance::Polity::new(config, codes, members, project, salt)
        });
        let proposals =
            admission::initial(members[0], &codes, &bootstrap).expect("invalid admission list");
        let issuers = proposals.iter().map(|p| p.2).collect();
        Self {
            network,
            members,
            codes: [ledger, birth],
            project,
            roles,
            bootstrap,
            issuers: cell::RefCell::new(issuers),
            proposals: cell::RefCell::new(proposals),
            proofs: Default::default(),
            polity: cell::RefCell::new(polity),
        }
    }
    pub fn directory(&self) -> Directory<'_> {
        Directory(self)
    }
    pub fn world_sky(&self) -> WorldSky<'_> {
        WorldSky(self)
    }
    pub fn world_grid(&self) -> WorldGrid<'_> {
        WorldGrid(self)
    }
    pub fn admission(&self) -> Admission<'_> {
        Admission(self)
    }
    pub fn governance(&self) -> Governance<'_> {
        Governance(self)
    }
    pub fn review(&self) -> Review<'_> {
        Review(self)
    }
    pub fn offices(&self) -> Offices<'_> {
        Offices(self)
    }
}
pub struct Directory<'a>(&'a WorldRegistry);
#[service]
impl Directory<'_> {
    #[export]
    pub fn descriptor(
        &self,
    ) -> (
        [u8; 32],
        [ActorId; 2],
        [[u8; 32]; 2],
        ActorId,
        (ActorId, ActorId),
        u32,
        u32,
        u32,
    ) {
        let r = self.0;
        (
            r.network,
            r.members,
            r.codes,
            r.project,
            r.roles,
            0,
            1,
            r.proofs.borrow().since,
        )
    }
    #[export]
    pub fn attest_ledger(
        &mut self,
        network: [u8; 32],
        birth: ActorId,
        codes: [[u8; 32]; 2],
        project: ActorId,
        roles: (ActorId, ActorId),
        enroll: [u8; 16],
        callback: [u8; 16],
    ) -> bool {
        assert_eq!(msg::value(), 0);
        let r = self.0;
        msg::source() == r.members[0]
            && network == r.network
            && birth == r.members[1]
            && codes == r.codes
            && project == r.project
            && roles == r.roles
            && r.proofs.borrow_mut().record(true, enroll, callback)
    }
    #[export]
    pub fn attest_birth(&mut self, origin: ActorId, enroll: [u8; 16], callback: [u8; 16]) -> bool {
        assert_eq!(msg::value(), 0);
        let r = self.0;
        msg::source() == r.members[1]
            && origin == r.members[0]
            && r.proofs.borrow_mut().record(false, enroll, callback)
    }
    // Public relay. No caller-selected destination, rights, epoch or start height.
    #[export]
    pub fn activate(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        let mut proofs = self.0.proofs.borrow_mut();
        let Some(callbacks) = proofs.grant(exec::block_height(), exec::block_timestamp()) else {
            return false;
        };
        for (to, entry) in self.0.members.into_iter().zip(callbacks) {
            let mut payload = entry.to_vec();
            (0u32, 1u32, proofs.since).encode_to(&mut payload);
            msg::send_bytes_with_gas(to, payload, 6_000_000_000, 0).expect("activation");
        }
        true
    }
}
#[test]
fn independent_proofs_are_required_and_replay_preserves_the_start() {
    for first in [true, false] {
        let mut proofs = Proofs::default();
        assert!(proofs.grant(1, 1000).is_none());
        assert!(proofs.record(first, [1; 16], [2; 16]));
        assert!(!proofs.record(!first, [9; 16], [3; 16]));
        assert!(proofs.grant(2, 2000).is_none());
        assert!(proofs.record(!first, [1; 16], [3; 16]));
        assert!(proofs.grant(0, 3000).is_none());
        let recipients = proofs.grant(3, 0).unwrap();
        assert!(!proofs.record(first, [1; 16], [4; 16]));
        assert_eq!(proofs.grant(6, 6000), Some(recipients));
        assert_eq!((proofs.since, proofs.activation_timestamp_ms), (3, 0));
    }
}
