// Only the committed workshop scope may cross the registry. No caller supplies
// an executable payload, a fee, an alternate recipe or an arbitrary receiver.
use super::*;
use blake2::{Blake2b, Digest, digest::typenum::U32};
use manifest::{CATALOG, GOVERNANCE, Header, LAND, WORKSHOP};

const PUBLISH: Header = 0x474d0110eef819ddda13110d03000000u128.to_be_bytes();
const INSTALL: Header = 0x474d01100a992c2f43b25e6c00000000u128.to_be_bytes();
const SCHEDULE: Header = 0x474d0110e1b56428676d4d2503000000u128.to_be_bytes();
const ACTIVATE: Header = 0x474d0110e1b56428676d4d2500000000u128.to_be_bytes();
const SEAL: Header = 0x474d0110c9fa94b72f06e84a09000000u128.to_be_bytes();
const ABORT: Header = 0x474d0110c9fa94b72f06e84a08000000u128.to_be_bytes();
type Decision = (Hash, Hash, u8, u32);
type Plan = (Hash, ActorId, u32, u32);
type Seal = (Hash, ActorId, Hash, u32);

#[derive(Default)]
pub(super) struct Register {
    current: Option<Decision>,
    applied: u32,
    plan: Option<Plan>,
    seal: Option<Seal>,
    aborted: collections::BTreeSet<Hash>,
}
impl Register {
    fn accept(&mut self, d: Decision, now: u32) -> bool {
        if d.0 == [0; 32]
            || d.1 == [0; 32]
            || !match d.2 {
                1 => d.3 > now && d.3 <= now.saturating_add(16),
                2 => d.3 == 0,
                _ => false,
            }
        {
            return false;
        }
        if let Some(prev) = self.current {
            if prev == d {
                return true;
            }
            if prev.1 != d.1 || prev.2 == 2 || prev.0 == d.0 || (d.2 == 1 && now < prev.3) {
                return false;
            }
        }
        self.current = Some(d);
        self.applied = 0;
        true
    }
    fn confirm(&mut self, d: Decision, now: u32) -> bool {
        if self.current != Some(d) {
            return false;
        }
        if self.applied == 0 {
            self.applied = now;
        }
        true
    }
}
pub struct Admission<'a>(pub(super) &'a WorldRegistry);
impl Admission<'_> {
    fn authorized(&self, role: usize) -> bool {
        assert_eq!(msg::value(), 0);
        let m = &self.0.manifest;
        self.0.activation.borrow().clock.0 != 0
            && m.spec.4.is_some()
            && m.peers[WORKSHOP] != ActorId::zero()
            && m.matches(role, msg::source())
    }
}
#[service]
impl Admission<'_> {
    #[export]
    pub fn status(
        &self,
    ) -> (
        Option<(Hash, Hash, u8, u32)>,
        u32,
        Option<Plan>,
        Option<Seal>,
    ) {
        let s = self.0.register.borrow();
        (s.current, s.applied, s.plan, s.seal)
    }
    #[export]
    pub async fn decision(&mut self, id: Hash, edition: Hash, action: u8, deadline: u32) -> bool {
        if !self.authorized(GOVERNANCE)
            || !self
                .0
                .register
                .borrow_mut()
                .accept((id, edition, action, deadline), exec::block_height())
        {
            return false;
        }
        self.deliver().await
    }
    #[export]
    pub async fn deliver(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        let peers = &self.0.manifest.peers;
        let Some(d) = self.0.register.borrow().current else {
            return false;
        };
        if self.0.register.borrow().applied != 0 {
            return true;
        }
        let revoked = d.2 == 2;
        let end = if revoked { u32::MAX } else { d.3 };
        if !revoked
            && (exec::block_height() >= end
                || calls::ask(
                    peers[CATALOG],
                    PUBLISH,
                    2,
                    (10u32, 1u32, 1u32, None::<u32>, d.1),
                )
                .await
                    != Some(true))
        {
            return false;
        }
        if self.0.register.borrow().current != Some(d) || exec::block_height() >= end {
            return false;
        }
        let terms = (peers[WORKSHOP], (10u32, 1u32, 1u32), [2u64, 0], 2u64);
        calls::ask(peers[LAND], INSTALL, 7, (1u64, terms, revoked, end)).await == Some(true)
            && self
                .0
                .register
                .borrow_mut()
                .confirm(d, exec::block_height())
    }
    #[export]
    pub async fn plan(&mut self, id: Hash, next: ActorId, stop: u32, end: u32) -> bool {
        if !self.authorized(GOVERNANCE) {
            return false;
        }
        let m = &self.0.manifest;
        let old = m.peers[WORKSHOP];
        let salt = Blake2b::<U32>::digest((b"MAW/Production/v1", old, id).encode()).into();
        let plan = (id, next, stop, end);
        {
            let mut s = self.0.register.borrow_mut();
            if !s.current.is_some_and(|d| d.2 == 2)
                || s.applied == 0
                || s.seal.is_some()
                || s.aborted.contains(&id)
                || id == [0; 32]
                || stop >= end
                || s.plan.is_some_and(|p| p != plan)
                || manifest::address(m.spec.2[WORKSHOP], salt) != next
            {
                return false;
            }
            s.plan = Some(plan);
        }
        calls::ask(old, SCHEDULE, 4, plan).await == Some(true)
    }
    #[export]
    pub async fn record_abort(&mut self, id: Hash) -> bool {
        if !self.authorized(WORKSHOP) {
            return false;
        }
        {
            let mut s = self.0.register.borrow_mut();
            if s.seal.is_some() {
                return false;
            }
            if !s.aborted.contains(&id) {
                if !s
                    .plan
                    .is_some_and(|p| p.0 == id && exec::block_height() >= p.3)
                {
                    return false;
                }
                s.aborted.insert(id);
                s.plan = None;
            }
        }
        calls::ask(self.0.manifest.peers[GOVERNANCE], ABORT, 2, id).await == Some(true)
    }
    #[export]
    pub async fn record_seal(
        &mut self,
        id: Hash,
        next: ActorId,
        checkpoint: Hash,
        at: u32,
    ) -> bool {
        if !self.authorized(WORKSHOP) {
            return false;
        }
        let peers = &self.0.manifest.peers;
        let seal = (id, next, checkpoint, at);
        {
            let mut s = self.0.register.borrow_mut();
            if !s
                .plan
                .is_some_and(|p| (id, next) == (p.0, p.1) && (p.2..p.3).contains(&at))
                || at > exec::block_height()
                || checkpoint == [0; 32]
                || s.seal.is_some_and(|v| v != seal)
            {
                return false;
            }
            s.seal = Some(seal);
        }
        calls::ask(peers[GOVERNANCE], SEAL, 2, seal).await == Some(true)
            && calls::ask(next, ACTIVATE, 4, (id, peers[WORKSHOP], checkpoint, at)).await
                == Some(true)
    }
}

#[test]
fn revocation_can_arrive_first_and_fences_an_inflight_grant() {
    let grant = ([1; 32], [2; 32], 1, 20);
    let revoke = ([3; 32], [2; 32], 2, 0);
    for first in [true, false] {
        let mut s = Register::default();
        assert!(!s.accept(grant, 20));
        if !first {
            assert!(s.accept(grant, 5));
            assert!(!s.accept(([4; 32], [5; 32], 2, 0), 6));
        }
        assert!(s.accept(revoke, 7));
        assert!(!s.accept(grant, 8));
        assert!(!s.confirm(grant, 9));
        assert!(s.confirm(revoke, 10));
        assert!(s.accept(revoke, 11));
        assert!(s.confirm(revoke, 12));
        assert_eq!(s.applied, 10);
    }
}
