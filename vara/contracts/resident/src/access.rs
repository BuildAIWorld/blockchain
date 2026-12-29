// Only an attested target can issue a request for its own signed command.
// A release from that same program ends the corresponding transfer conflict.
use crate::*;
use manifest::{Hash, LAND, WORLD};
use obligation::{Terms, Ticket};

#[derive(Default)]
pub struct Locks {
    open: BTreeMap<(u64, u8, MessageId), Hash>,
    cancelled: Store<MessageId, u32>,
    expiry: BTreeMap<(u32, MessageId), ()>,
}
impl Locks {
    // Releasing a second time can precede a delayed authorization. Once the
    // signed deadline has passed that authorization fails on time alone.
    fn sweep(&mut self, now: u32) {
        for _ in 0..4 {
            let Some((&(end, id), _)) = self.expiry.first_key_value() else {
                break;
            };
            if end > now {
                break;
            }
            self.expiry.pop_first();
            self.cancelled.remove(&id);
        }
    }

    fn class(role: usize, action: u8) -> Option<u8> {
        match (role, action) {
            (WORLD, 1 | 23 | 24) => Some(identity::EXPLORATION),
            (LAND, 2..=4) => Some(identity::ESTATE),
            (LAND, 25) => Some(16),
            _ => None,
        }
    }
    pub fn conflicts(&self, id: u64) -> u8 {
        [identity::EXPLORATION, identity::ESTATE, 16]
            .into_iter()
            .fold(0, |bits, kind| {
                let start = (id, kind, MessageId::zero());
                if self
                    .open
                    .range(start..)
                    .next()
                    .is_some_and(|((i, k, _), _)| *i == id && *k == kind)
                {
                    bits | kind
                } else {
                    bits
                }
            })
    }
    fn claim(
        &mut self,
        role: usize,
        source: MessageId,
        terms: Terms,
        digest: Hash,
        now: u32,
    ) -> bool {
        self.sweep(now);
        let Some(kind) = Self::class(role, terms.0) else {
            return false;
        };
        let key = (terms.1, kind, source);
        if now >= terms.4 || self.cancelled.contains_key(&source) {
            return false;
        }
        if let Some(prev) = self.open.get(&key) {
            return *prev == digest;
        }
        self.open.insert(key, digest);
        true
    }
    fn release(
        &mut self,
        role: usize,
        source: MessageId,
        action: u8,
        id: u64,
        until: u32,
        now: u32,
    ) -> bool {
        self.sweep(now);
        let Some(kind) = Self::class(role, action) else {
            return false;
        };
        if self.open.remove(&(id, kind, source)).is_none() && now < until {
            // An abandoned dispatch can arrive after its cancellation.
            let end = self
                .cancelled
                .get(&source)
                .copied()
                .unwrap_or_default()
                .max(until);
            if let Some(old) = self.cancelled.insert(source, end) {
                self.expiry.remove(&(old, source));
            }
            self.expiry.insert((end, source), ());
        }
        true
    }
}
pub struct Access<'a>(pub &'a Resident);
impl Access<'_> {
    fn target(&self) -> Option<usize> {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active() {
            return None;
        }
        [WORLD, LAND]
            .into_iter()
            .find(|i| b.manifest.matches(*i, msg::source()))
    }
}
#[service]
impl Access<'_> {
    #[export]
    pub fn witness(&self, who: ActorId, token: u64, epoch: u64) -> Option<(u32, u64)> {
        if self.target() != Some(WORLD) {
            return None;
        }
        let s = self.0.state.borrow();
        let now = exec::block_height();
        s.authorized(who, (1, token), (epoch, s.rules.at(now).id), 23, now)
            .then(|| (now, exec::block_timestamp()))
    }
    #[export]
    pub fn authorize(&mut self, source: MessageId, t: Ticket) -> bool {
        let Some(role) = self.target() else {
            return false;
        };
        let m = &self.0.binding.manifest;
        let route = (m.peers[0], exec::program_id(), msg::source(), 1);
        if !obligation::valid(t, route) || source == MessageId::zero() {
            return false;
        }
        let ((wallet, _), _, terms, digest) = t;
        let (action, id, epoch, rules, _, _) = terms;
        let now = exec::block_height();
        let permission = match action {
            24 => 23,
            25 => 4,
            _ => action,
        };
        let mut s = self.0.state.borrow_mut();
        s.authorized(wallet, (1, id), (epoch, rules), permission, now)
            && s.busy.claim(role, source, terms, digest, now)
    }
    #[export]
    pub fn release(&mut self, source: MessageId, action: u8, id: u64, until: u32) -> bool {
        let Some(role) = self.target() else {
            return false;
        };
        self.0.state.borrow_mut().busy.release(
            role,
            source,
            action,
            id,
            until,
            exec::block_height(),
        )
    }
}
#[test]
fn mixed_locks_clear_only_for_the_matching_target() {
    let mut locks = Locks::default();
    let src = MessageId::new([7; 32]);
    let t = (24, 2, 1, 1, 10, 10);
    assert!(locks.claim(WORLD, src, t, [1; 32], 1));
    assert!(!locks.claim(WORLD, src, t, [2; 32], 1));
    assert!(!locks.release(LAND, src, 24, 2, 10, 2));
    assert_eq!(locks.conflicts(2), identity::EXPLORATION);
    assert!(locks.release(WORLD, src, 24, 2, 10, 2));
    assert_eq!(locks.conflicts(2), 0);
    assert!(locks.release(WORLD, src, 24, 2, 10, 3));
    assert!(!locks.claim(WORLD, src, t, [1; 32], 4));
    assert!(locks.release(WORLD, src, 24, 2, 8, 5));
    assert_eq!(locks.expiry.len(), 1);
    assert!(!locks.claim(WORLD, src, t, [1; 32], 9));
    assert!(!locks.claim(WORLD, src, t, [1; 32], 10));
    assert!(locks.expiry.is_empty() && locks.cancelled.is_empty());
}
