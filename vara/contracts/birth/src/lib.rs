#![cfg_attr(target_arch = "wasm32", no_std)]
use sails_rs::{gstd::msg, prelude::*};

// Immutable signing endpoint. The world commits the record and grants access in
// the same message that checks terrain. No dangling reservations or reply locks.
#[path = "../../identity_fee.rs"]
mod identity_fee;
use identity_fee::{IDENTITY_FEE as FEE, MODEL_COUNT, RULE_VERSION};
pub struct Birth {
    sealed: cell::Cell<u128>,
    world: ActorId,
    entry: [u8; 16],
}
#[program]
impl Birth {
    pub fn new(world: ActorId, entry: [u8; 16]) -> Self {
        assert_ne!(world, ActorId::zero());
        Self {
            world,
            entry,
            sealed: cell::Cell::new(0),
        }
    }
    pub fn registry(&self) -> Registry<'_> {
        Registry(self)
    }
}
pub struct Registry<'a>(&'a Birth);
fn valid(name: &str, model: u32, gender: u8) -> bool {
    (1..=MODEL_COUNT).contains(&model) && gender <= 2 && name.len() <= 96 &&
    !name.is_empty() && name.trim() == name && name.chars().count() <= 24 &&
    name.chars().any(char::is_alphanumeric) &&
    !name.chars().any(|c| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
}
#[service]
impl Registry<'_> {
    #[export]
    pub fn binding(&self) -> (ActorId, [u8; 16], u32) {
        (self.0.world, self.0.entry, MODEL_COUNT)
    }
    #[export]
    pub fn sealed(&self) -> u128 {
        self.0.sealed.get()
    }
    // No withdrawal entry. Born forwards only the value supplied by its caller.
    #[export]
    pub fn seal(&mut self) {
        assert_eq!(msg::source(), self.0.world);
        assert_eq!(msg::value(), FEE / 2);
        self.0.sealed.set(self.0.sealed.get() + FEE / 2);
    }
    #[export]
    pub fn born(
        &mut self,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        rules: u32,
    ) -> CommandReply<bool> {
        if rules != RULE_VERSION
            || msg::value() != FEE
            || nonce == 0
            || !valid(&name, model, gender)
        {
            return CommandReply::new(false).with_value(msg::value());
        }
        let mut payload = self.0.entry.to_vec();
        (msg::source(), msg::id(), nonce, tile, name, model, gender).encode_to(&mut payload);
        msg::send_bytes_with_gas(self.0.world, payload, 32_000_000_000, FEE)
            .expect("send registration");
        CommandReply::new(true)
    }
}
#[test]
fn profile_limits() {
    for i in 1..=MODEL_COUNT {
        assert!(valid("星野", i, 0));
    }
    for name in ["", "  ", "a\nb", "bob\u{202e}", &"星".repeat(25)] {
        assert!(!valid(name, 1, 1));
    }
    assert!(valid(&"星".repeat(24), 24, 2));
    assert!(!valid("A", 0, 1) && !valid("A", 25, 1) && !valid("A", 1, 3));
}
