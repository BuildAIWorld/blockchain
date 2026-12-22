use manifest::{Hash, Manifest, ROOT, Spec};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

#[derive(Default)]
struct Activation {
    seen: u16,
    clock: (u32, u64),
}
impl Activation {
    fn record(&mut self, m: &Manifest, role: u8, source: ActorId, salt: Hash) -> bool {
        if role == 0 || salt != m.salt || !m.matches(role as usize, source) {
            return false;
        }
        self.seen |= 1 << role;
        true
    }
    fn seal(&mut self, m: &Manifest, source: ActorId, now: u32, time: u64) -> bool {
        if !m.matches(ROOT, source) || self.seen | 1 != m.mask || now == 0 {
            return false;
        }
        if self.clock.0 == 0 {
            self.clock = (now, time)
        }
        true
    }
}

pub struct WorldRegistry {
    manifest: Manifest,
    register: cell::RefCell<permissions::Register>,
    activation: cell::RefCell<Activation>,
}
#[program]
impl WorldRegistry {
    pub fn new(spec: Spec) -> Self {
        assert_eq!(msg::value(), 0);
        Self {
            manifest: Manifest::derive(spec),
            register: Default::default(),
            activation: Default::default(),
        }
    }
    pub fn directory(&self) -> Directory<'_> {
        Directory(self)
    }
    pub fn admission(&self) -> Admission<'_> {
        Admission(self)
    }
}

pub struct Directory<'a>(&'a WorldRegistry);
#[service]
impl Directory<'_> {
    #[export]
    pub fn descriptor(&self) -> (Spec, Hash, [ActorId; 10], u16, u16, (u32, u64)) {
        let m = &self.0.manifest;
        let a = self.0.activation.borrow();
        (m.spec, m.salt, m.peers, m.mask, a.seen | 1, a.clock)
    }
    #[export]
    pub fn attest(&mut self, role: u8, salt: Hash) -> bool {
        assert_eq!(msg::value(), 0);
        let m = &self.0.manifest;
        m.matches(ROOT, exec::program_id())
            && self
                .0
                .activation
                .borrow_mut()
                .record(m, role, msg::source(), salt)
    }
    #[export]
    pub fn activate(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        self.0.activation.borrow_mut().seal(
            &self.0.manifest,
            exec::program_id(),
            exec::block_height(),
            exec::block_timestamp(),
        )
    }
    #[export]
    pub fn deliver(&mut self, role: u8) -> bool {
        assert_eq!(msg::value(), 0);
        let m = &self.0.manifest;
        let clock = self.0.activation.borrow().clock;
        let Some(&peer) = m.peers.get(role as usize) else {
            return false;
        };
        if clock.0 == 0 || role == 0 || peer == ActorId::zero() {
            return false;
        }
        let mut payload = m.spec.7.to_vec();
        (m.salt, clock).encode_to(&mut payload);
        msg::send_bytes_with_gas(peer, payload, 6_000_000_000, 0).is_ok()
    }
}

#[test]
fn every_declared_program_is_required_before_a_single_activation() {
    let mut spec = manifest::fixture();
    spec.2[manifest::MESSAGE] = [21; 32];
    let m = Manifest::derive(spec);
    let mut a = Activation::default();
    let root = m.peers[ROOT];
    assert!(!a.record(&m, 0, root, m.salt));
    assert!(!a.record(&m, 255, root, m.salt));
    for i in 1..=manifest::MESSAGE {
        assert!(!a.seal(&m, root, 3, 1200));
        assert!(!a.record(&m, i as u8, root, m.salt));
        assert!(!a.record(&m, i as u8, m.peers[i], [9; 32]));
        for _ in 0..2 {
            assert!(a.record(&m, i as u8, m.peers[i], m.salt))
        }
    }
    assert!(!a.seal(&m, m.peers[1], 4, 1300));
    assert!(a.seal(&m, root, 5, 1350));
    assert!(a.seal(&m, root, 6, 1400));
    assert_eq!(a.clock, (5, 1350));
}
