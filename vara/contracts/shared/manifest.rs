// All programs derive exactly the same peers. Constructor simulation does not
// supply a salt, so we check our own address on binding, before any authority.
use blake2::{Blake2b, Digest, digest::typenum::U32};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

pub type Hash = [u8; 32];
pub type Header = [u8; 16];
pub type Charter = (ActorId, [ActorId; 2]);
// Genesis timing bounds (blocks / native base units):
// (gov_notice, gov_window, gov_delivery, gov_term, bond_hold, bond_amount,
//  rule_notice, drain_blocks, max_pause, pause_cooldown)
pub type Timing = (u32, u32, u32, u32, u32, u128, u32, u32, u32, u32);
pub const DEFAULT_TIMING: Timing = (6, 100, 16, 60, 300, 1_000_000_000_000, 12, 1200, 120, 120);
// Chain, nonce, code IDs (11 slots), project, optional charter, ABI commitment,
// scoped message headers verified against Sails metadata before deployment, timing.
pub type Centers = (u8, [(i32, i32); 9]);
pub fn centers((count, slots): &Centers) -> &[(i32, i32)] {
    let n = usize::from(*count);
    assert!((1..=9).contains(&n) && (n != 1 || slots[0] == (0, 0)));
    assert!(slots[n..].iter().all(|p| *p == (0, 0)));
    for (i, &(x, y)) in slots[..n].iter().enumerate() {
        assert!((-524287..=524286).contains(&x) && (-524287..=524286).contains(&y));
        assert!(
            slots[..i]
                .iter()
                .all(|&(a, b)| x.abs_diff(a).max(y.abs_diff(b)) >= 4)
        );
    }
    &slots[..n]
}
pub type SurveyTiming = (u32, u32, u32);
pub const DEFAULT_SURVEY: SurveyTiming = (4, 4, 8);

pub fn valid_survey((registration, observation, grace): SurveyTiming) -> bool {
    registration > 0
        && observation >= 2
        && grace > 0
        && registration
            .checked_add(observation)
            .and_then(|n| n.checked_add(1))
            .and_then(|n| n.checked_add(grace))
            .is_some()
}

pub type Spec = (
    Hash,
    Hash,
    [Hash; 11],
    ActorId,
    Option<Charter>,
    Hash,
    Header,
    Header,
    Timing,
    Centers,
    SurveyTiming,
);
pub const ATTEST: Header = [
    71, 77, 1, 16, 96, 248, 18, 135, 168, 243, 254, 40, 1, 0, 0, 0,
];
pub const GRANT: Header = [
    71, 77, 1, 16, 79, 155, 55, 61, 213, 22, 146, 160, 2, 0, 0, 0,
];
pub const ROOT: usize = 0;
pub const ENVIRONMENT: usize = 1;
pub const CATALOG: usize = 2;
pub const RESIDENT: usize = 3;
pub const WORLD: usize = 4;
pub const LAND: usize = 5;
pub const MESSAGE: usize = 6;
pub const GOVERNANCE: usize = 7;
pub const BOND: usize = 8;
pub const WORKSHOP: usize = 9;
pub const TREASURY: usize = 10;

pub fn address(code: Hash, salt: Hash) -> ActorId {
    let id: Hash = Blake2b::<U32>::new()
        .chain_update(b"program_from_user")
        .chain_update(code)
        .chain_update(salt)
        .finalize()
        .into();
    ActorId::new(id)
}

pub struct Manifest {
    pub spec: Spec,
    pub peers: [ActorId; 11],
    pub salt: Hash,
    pub mask: u16,
}
impl Manifest {
    pub fn derive(spec: Spec) -> Self {
        let (network, nonce, codes, project, charter, abi, attest, grant, timing, sites, survey) =
            spec;
        assert!(valid_survey(survey));
        centers(&sites);
        assert!(![network, nonce, abi].contains(&[0; 32]));
        assert!(project != ActorId::zero() && attest == ATTEST && grant == GRANT);
        assert!(
            timing.0 > 0
                && timing.1 > timing.0
                && timing.2 > 0
                && timing.3 > 0
                && timing.4 > 0
                && timing.5 > 0
                && timing.6 > 0
                && timing.7 > 0
                && timing.8 > 0
                && timing.9 > 0
        );
        let salt: Hash = Blake2b::<U32>::digest((b"MAW/World/v6", spec).encode()).into();
        let mut peers = [ActorId::zero(); 11];
        let mut mask = 0;
        for (index, code) in codes.iter().enumerate() {
            if *code == [0; 32] {
                assert!(index > LAND);
                continue;
            }
            assert!(!codes[..index].contains(code));
            let peer = address(*code, salt);
            assert!(peer != project && peer != ActorId::zero() && !peers[..index].contains(&peer));
            mask |= 1 << index;
            peers[index] = peer;
        }
        assert_eq!(charter.is_some(), peers[GOVERNANCE] != ActorId::zero());
        assert!(charter.is_some() || peers[BOND] == ActorId::zero());
        if let Some((founder, [a, b])) = charter {
            assert!(founder != ActorId::zero() && founder != project && !peers.contains(&founder));
            if [a, b] != [ActorId::zero(); 2] {
                assert!(a != b && ![a, b].contains(&ActorId::zero()));
                for seat in [a, b] {
                    assert!(seat != founder && seat != project && !peers.contains(&seat));
                }
            }
        }
        Self {
            spec,
            peers,
            salt,
            mask,
        }
    }
    pub fn matches(&self, role: usize, who: ActorId) -> bool {
        who != ActorId::zero() && self.peers.get(role) == Some(&who)
    }
    pub fn identity(&self) -> (Hash, ActorId) {
        (self.spec.0, self.peers[ROOT])
    }
    pub fn treasury(&self) -> ActorId {
        if self.peers[TREASURY] != ActorId::zero() {
            self.peers[TREASURY]
        } else {
            self.spec.3
        }
    }
    pub fn timing(&self) -> Timing {
        self.spec.8
    }
    pub fn gov_timing(&self) -> (u32, u32, u32, u32) {
        let t = self.spec.8;
        (t.0, t.1, t.2, t.3)
    }
    pub fn bond_timing(&self) -> (u32, u128) {
        let t = self.spec.8;
        (t.4, t.5)
    }
    pub fn lifecycle_timing(&self) -> (u32, u32, u32, u32) {
        let t = self.spec.8;
        (t.6, t.7, t.8, t.9)
    }
}

pub struct Binding {
    pub manifest: Manifest,
    role: u8,
    clock: cell::Cell<(u32, u64)>,
}
impl Binding {
    pub fn new(spec: Spec, role: usize) -> Self {
        assert_eq!(msg::value(), 0);
        let manifest = Manifest::derive(spec);
        assert!(role > ROOT && manifest.peers[role] != ActorId::zero());
        Self {
            manifest,
            role: role as u8,
            clock: Default::default(),
        }
    }
    #[cfg(test)]
    pub fn test_binding(role: usize) -> Self {
        let mut spec = fixture();
        spec.2[role] = [role as u8 + 1; 32];
        Self {
            manifest: Manifest::derive(spec),
            role: role as u8,
            clock: Default::default(),
        }
    }
    pub fn clock(&self) -> (u32, u64) {
        self.clock.get()
    }
    pub fn active(&self) -> bool {
        self.clock().0 != 0
    }
    fn bound(&self) -> bool {
        self.manifest
            .matches(self.role as usize, exec::program_id())
    }
    fn accept(&self, source: ActorId, salt: Hash, clock: (u32, u64), height: u32) -> bool {
        if !self.manifest.matches(ROOT, source)
            || self.manifest.salt != salt
            || clock.0 == 0
            || clock.0 > height
        {
            return false;
        }
        if self.active() {
            return self.clock() == clock;
        }
        self.clock.set(clock);
        true
    }
}

pub struct Registration<'a>(pub &'a Binding);
#[service]
impl Registration<'_> {
    #[export]
    pub fn descriptor(&self) -> (Hash, u8, ActorId, (u32, u64)) {
        let b = self.0;
        (b.manifest.salt, b.role, b.manifest.peers[ROOT], b.clock())
    }
    #[export]
    pub fn attest(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        let b = self.0;
        if !b.bound() {
            return false;
        }
        let mut data = b.manifest.spec.6.to_vec();
        (b.role, b.manifest.salt).encode_to(&mut data);
        msg::send_bytes_with_gas(b.manifest.peers[ROOT], data, 6_000_000_000, 0).is_ok()
    }
    #[export]
    pub fn grant(&mut self, salt: Hash, clock: (u32, u64)) -> bool {
        assert_eq!(msg::value(), 0);
        self.0.bound()
            && self
                .0
                .accept(msg::source(), salt, clock, exec::block_height())
    }
}

#[cfg(test)]
pub fn fixture() -> Spec {
    let mut codes = [[0; 32]; 11];
    for (i, code) in codes.iter_mut().enumerate().take(6) {
        *code = [i as u8 + 1; 32];
    }
    (
        [9; 32],
        [10; 32],
        codes,
        ActorId::new([11; 32]),
        None,
        [12; 32],
        ATTEST,
        GRANT,
        DEFAULT_TIMING,
        (1, [(0, 0); 9]),
        DEFAULT_SURVEY,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changing_chain_recipient_or_abi_changes_every_peer() {
        let original = fixture();
        let m = Manifest::derive(original);
        for i in 0..6 {
            let mut changed = original;
            match i {
                0 => changed.0 = [21; 32],
                1 => changed.1 = [21; 32],
                2 => changed.2[LAND] = [21; 32],
                3 => changed.3 = ActorId::new([21; 32]),
                5 => {
                    changed.9.0 = 2;
                    changed.9.1[1] = (4, 0);
                }
                _ => changed.5 = [21; 32],
            }
            let next = Manifest::derive(changed);
            for j in 0..=LAND {
                assert_ne!(m.peers[j], next.peers[j]);
            }
        }
    }
    #[test]
    fn only_the_bound_directory_can_activate_once() {
        let manifest = Manifest::derive(fixture());
        let root = manifest.peers[ROOT];
        let salt = manifest.salt;
        let binding = Binding {
            manifest,
            role: WORLD as u8,
            clock: Default::default(),
        };
        assert!(!binding.accept(ActorId::zero(), salt, (5, 1), 7));
        assert!(!binding.accept(root, [4; 32], (5, 1), 7));
        assert!(!binding.accept(root, salt, (8, 1), 7));
        assert!(binding.accept(root, salt, (5, 1), 7));
        assert!(binding.accept(root, salt, (5, 1), 8));
        assert!(!binding.accept(root, salt, (5, 2), 8));
        assert!(!binding.accept(root, salt, (6, 1), 8));
    }
    #[test]
    #[should_panic]
    fn reject_missing_required_code() {
        let mut spec = fixture();
        spec.2[RESIDENT] = [0; 32];
        Manifest::derive(spec);
    }
    #[test]
    #[should_panic]
    fn reject_governance_without_charter() {
        let mut spec = fixture();
        spec.2[GOVERNANCE] = [19; 32];
        Manifest::derive(spec);
    }
}

#[test]
fn genesis_config_is_canonical_and_leaves_room_for_rings() {
    let mut slots = [(0, 0); 9];
    for (i, p) in slots.iter_mut().enumerate() {
        *p = (i as i32 * 4, 0);
    }
    assert_eq!(centers(&(9, slots)), slots);
    for (n, first) in [
        (0, (0, 0)),
        (10, (0, 0)),
        (1, (1, 0)),
        (2, (4, 0)),
        (2, (1, 3)),
        (2, (524287, 0)),
        (2, (-524288, 0)),
        (2, (0, 524287)),
        (2, (0, -524288)),
    ] {
        let mut c = (n, [(0, 0); 9]);
        c.1[0] = first;
        if n == 2 {
            c.1[1] = (4, 0);
        }
        assert!(std::panic::catch_unwind(|| centers(&c)).is_err());
    }
    assert!(std::panic::catch_unwind(|| centers(&(8, slots)).len()).is_err());
}
