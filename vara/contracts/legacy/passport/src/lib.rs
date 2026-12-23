#![cfg_attr(target_arch = "wasm32", no_std)]

use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

const PRICE: u128 = 10_000_000_000_000;
const TREASURY_SHARE: u128 = PRICE * 8 / 10;

type Passport = (u32, u64, String, u8, String);

#[derive(Default)]
struct Registry {
    books: collections::BTreeMap<(u8, ActorId), Passport>,
    owners: collections::BTreeMap<(u8, u32), ActorId>,
    issued: [u32; 2],
}

// Portrait codes are permanent. Adding artwork to the catalog must not change this ABI.
fn valid_profile(name: &str, _avatar: u8, bio: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && name.chars().count() <= 32
        && bio.chars().count() <= 160
        && !name.chars().chain(bio.chars()).any(char::is_control)
}

pub struct World {
    treasury: [ActorId; 2],
    operator: ActorId,
    registry: cell::RefCell<Registry>,
}

#[program]
impl World {
    pub fn new(aurora: ActorId, solara: ActorId, operator: ActorId) -> Self {
        assert!(aurora != solara && aurora != operator && solara != operator);
        assert!(![aurora, solara, operator].contains(&ActorId::zero()));
        Self {
            treasury: [aurora, solara],
            operator,
            registry: Default::default(),
        }
    }
    pub fn passports(&self) -> Passports<'_> {
        Passports(self)
    }
}

pub struct Passports<'a>(&'a World);

#[service]
impl Passports<'_> {
    #[export]
    pub fn country(&self, country: u8) -> Option<(String, String, ActorId, ActorId, u128, u128)> {
        let (name, symbol) = match country {
            0 => ("Aurora", "AUR"),
            1 => ("Solara", "SOLA"),
            _ => return None,
        };
        Some((
            name.into(),
            symbol.into(),
            self.0.treasury[country as usize],
            self.0.operator,
            PRICE,
            TREASURY_SHARE,
        ))
    }

    #[export]
    pub fn passport(&self, country: u8, owner: ActorId) -> Option<(u32, u64, String, u8, String)> {
        self.0
            .registry
            .borrow()
            .books
            .get(&(country, owner))
            .cloned()
    }

    #[export]
    pub fn owner_of(&self, country: u8, serial: u32) -> Option<ActorId> {
        self.0
            .registry
            .borrow()
            .owners
            .get(&(country, serial))
            .copied()
    }

    // Serial zero is reserved for rejection. The attached value is returned with the reply.
    #[export]
    pub fn buy(&mut self, country: u8, name: String, avatar: u8, bio: String) -> CommandReply<u32> {
        let owner = msg::source();
        let value = msg::value();
        let mut registry = self.0.registry.borrow_mut();
        let index = country as usize;
        if value != PRICE
            || index >= self.0.treasury.len()
            || registry.books.contains_key(&(country, owner))
            || !valid_profile(&name, avatar, &bio)
            || registry.issued[index] == u32::MAX
        {
            return CommandReply::new(0).with_value(value);
        }
        // Zero forwarding gas credits ordinary accounts directly instead of creating mailbox claims.
        msg::send_bytes_with_gas(self.0.treasury[index], [], 0, TREASURY_SHARE)
            .expect("treasury payment");
        msg::send_bytes_with_gas(self.0.operator, [], 0, PRICE - TREASURY_SHARE)
            .expect("operations payment");
        registry.issued[index] += 1;
        let serial = registry.issued[index];
        registry.owners.insert((country, serial), owner);
        registry.books.insert(
            (country, owner),
            (serial, exec::block_timestamp(), name, avatar, bio),
        );
        CommandReply::new(serial)
    }
}

#[test]
fn profile_boundaries() {
    assert!(valid_profile(&"星".repeat(32), 3, &"🌏".repeat(160)));
    assert!(!valid_profile(&"星".repeat(33), 0, ""));
    assert!(!valid_profile(" ", 0, ""));
    assert!(valid_profile("x", 16, ""));
    assert!(valid_profile("x", u8::MAX, &"星".repeat(160)));
    assert!(!valid_profile("x", 0, "a\nb"));
    assert!(!valid_profile("x", 0, &"🌏".repeat(161)));
}
