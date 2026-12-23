// Shared by the two initial actors. The address is immutable; a relay can only
// re-send the same proof and the same whole-world, first-generation grant.
use sails_rs::{gstd::msg, prelude::*};

pub const SCOPE: (u32, u32) = (0, 1);
pub struct Binding {
    root: ActorId,
    entry: [u8; 16],
    since: cell::Cell<u32>,
}
impl Binding {
    pub fn new(root: ActorId, entry: [u8; 16]) -> Self {
        assert_ne!(root, ActorId::zero());
        assert_ne!(entry, [0; 16]);
        Self {
            root,
            entry,
            since: Default::default(),
        }
    }
    pub fn status(&self) -> (ActorId, u32, u32, u32) {
        (self.root, SCOPE.0, SCOPE.1, self.since.get())
    }
    pub fn active(&self, scope: (u32, u32)) -> bool {
        self.since.get() != 0 && scope == SCOPE
    }
    pub fn accept(&self, sender: ActorId, scope: (u32, u32), start: u32, now: u32) -> bool {
        if sender != self.root || scope != SCOPE || start == 0 || start > now {
            return false;
        }
        if self.since.get() != 0 {
            return self.since.get() == start;
        }
        self.since.set(start);
        true
    }
    pub fn attest(&self, proof: impl Encode) -> bool {
        assert_eq!(msg::value(), 0);
        let mut payload = self.entry.to_vec();
        proof.encode_to(&mut payload);
        msg::send_bytes_with_gas(self.root, payload, 8_000_000_000, 0).is_ok()
    }
}

#[test]
fn scoped_grant_cannot_be_forged_or_replaced() {
    let root = ActorId::new([1; 32]);
    let binding = Binding::new(root, [9; 16]);
    assert!(!binding.active(SCOPE));
    assert!(!binding.accept(ActorId::new([2; 32]), SCOPE, 1, 2));
    for scope in [(0, 0), (1, 1), (0, 2)] {
        assert!(!binding.accept(root, scope, 1, 2));
    }
    assert!(!binding.accept(root, SCOPE, 3, 2));
    assert!(binding.accept(root, SCOPE, 2, 2));
    assert!(binding.accept(root, SCOPE, 2, 3));
    assert!(!binding.accept(root, SCOPE, 3, 3));
    assert!(binding.active(SCOPE));
    assert!(!binding.active((0, 2)));
}
