#![cfg_attr(target_arch = "wasm32", no_std)]
mod succession;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
pub use succession::Succession;

// Checked against Sails metadata in scripts/abi.mjs.
const ATTEST: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x7b, 0x90, 0x33, 0x7c, 0x6d, 0x2d, 0x77, 0x9f, 0, 0, 0, 0,
];
const SETTLE: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xde, 0xcd, 0x38, 0xbd, 0xc9, 0x1c, 0x83, 0x66, 0x05, 0x00, 0x00, 0x00,
];
// DEV reference recipe. Quantity is in this issuer's namespace, never
// native timber or ore. Replaying Make cannot change a source's clock.
const CYCLE: u32 = 10;
const LIMIT: u32 = 32;
#[derive(Clone, Copy, Encode, Decode, PartialEq, Eq, Debug)]
#[codec(crate=scale_codec)]
struct Source {
    owner: u64,
    started: u32,
    last: u32,
    issued: u32,
}

impl Source {
    fn claim(&mut self, owner: u64, period: u32, accepted: u32) -> bool {
        if owner != self.owner
            || period <= self.last
            || self.issued >= LIMIT
            || accepted.checked_sub(self.started).map(|n| n / CYCLE) != Some(period)
        {
            return false;
        }
        self.last = period;
        self.issued += 1;
        true
    }
}

pub struct Workshop {
    migration: cell::RefCell<succession::State>,
    root: ActorId,
    ledger: ActorId,
    issuer: u64,
    items: cell::RefCell<collections::BTreeMap<u64, Source>>,
    balances: cell::RefCell<collections::BTreeMap<u64, u128>>,
}
#[program]
impl Workshop {
    pub fn new(root: ActorId, ledger: ActorId, issuer: u64, predecessor: ActorId) -> Self {
        assert!(
            msg::value() == 0
                && root != ledger
                && root != ActorId::zero()
                && ledger != ActorId::zero()
                && issuer != 0
        );
        Self {
            migration: cell::RefCell::new(succession::State::new(predecessor)),
            root,
            ledger,
            issuer,
            items: Default::default(),
            balances: Default::default(),
        }
    }
    pub fn craft(&self) -> Craft<'_> {
        Craft(self)
    }
    pub fn production(&self) -> Production<'_> {
        Production(self)
    }
    pub fn succession(&self) -> Succession<'_> {
        Succession(self)
    }
}

impl Workshop {
    async fn confirm(&self, serial: u64, version: u64) -> Option<u64> {
        let mut payload = SETTLE.to_vec();
        (serial, msg::source(), version).encode_to(&mut payload);
        let reply = msg::send_bytes_for_reply(self.ledger, payload, 0, 0)
            .ok()?
            .await
            .ok()?;
        receipt(&reply)
    }
}
pub struct Craft<'a>(&'a Workshop);
fn receipt(bytes: &[u8]) -> Option<u64> {
    let mut header = SETTLE;
    header[14] = 5;
    let data = bytes.strip_prefix(&header)?;
    let token = u64::from_le_bytes(data.try_into().ok()?);
    (token != 0).then_some(token)
}
#[service]
impl Craft<'_> {
    #[export]
    pub fn bind(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        if self.0.migration.borrow().standby() {
            return false;
        }
        let mut payload = ATTEST.to_vec();
        (self.0.issuer, self.0.ledger).encode_to(&mut payload);
        msg::send_bytes_with_gas(self.0.root, payload, 30_000_000_000, 0).is_ok()
    }
    // A local hit never bypasses the current controller check. No mutable
    // borrow across await, and the authoritative serial survives a lost reply.
    #[export]
    pub async fn make(&mut self, serial: u64, version: u64) -> bool {
        assert_eq!(msg::value(), 0);
        if self.0.migration.borrow().standby()
            || !self.0.migration.borrow().writable(exec::block_height())
        {
            return false;
        }
        let Some(token) = self.0.confirm(serial, version).await else {
            return false;
        };
        if self.0.migration.borrow().standby()
            || !self.0.migration.borrow().writable(exec::block_height())
        {
            return false;
        }
        self.0
            .items
            .borrow_mut()
            .entry(serial)
            .or_insert(Source {
                owner: token,
                started: exec::block_height(),
                last: 0,
                issued: 0,
            })
            .owner
            == token
    }
    #[export]
    pub fn item(&self, serial: u64) -> Option<(ActorId, u64, u64)> {
        self.0
            .items
            .borrow()
            .get(&serial)
            .map(|item| (self.0.ledger, self.0.issuer, item.owner))
    }
}
#[test]
fn exact_receipt() {
    let mut reply = SETTLE.to_vec();
    reply.extend(7u64.to_le_bytes());
    assert_eq!(receipt(&reply), None);
    reply[14] = 5;
    assert_eq!(receipt(&reply), Some(7));
    reply[16] = 0;
    assert_eq!(receipt(&reply), None);
    reply[16] = 1;
    reply.push(0);
    assert_eq!(receipt(&reply), None);
}

pub struct Production<'a>(&'a Workshop);
#[service]
impl Production<'_> {
    #[export]
    pub fn policy(&self) -> (ActorId, ActorId, u64, u32, u32) {
        (self.0.root, self.0.ledger, self.0.issuer, CYCLE, LIMIT)
    }
    #[export]
    pub fn source(&self, serial: u64) -> Option<(u64, u32, u32, u32)> {
        self.0
            .items
            .borrow()
            .get(&serial)
            .map(|s| (s.owner, s.started, s.last, s.issued))
    }
    #[export]
    pub fn balance(&self, token: u64) -> u128 {
        self.0
            .balances
            .borrow()
            .get(&token)
            .copied()
            .unwrap_or_default()
    }
    // Only existing, irrevocably settled items qualify. Production must
    // never settle a new order. The original receipt authenticates control
    // in the ledger and fixes the beneficiary even across async handover.
    #[export]
    pub async fn collect(&mut self, serial: u64, version: u64, period: u32) -> bool {
        assert_eq!(msg::value(), 0);
        let accepted = exec::block_height();
        if !self.0.migration.borrow().writable(accepted) {
            return false;
        }
        let Some(owner) = self.0.items.borrow().get(&serial).map(|s| s.owner) else {
            return false;
        };
        let authenticated = if self.0.migration.borrow().standby() {
            self.0.current(owner, version).await
        } else {
            self.0.confirm(serial, version).await == Some(owner)
        };
        if !authenticated || !self.0.migration.borrow().writable(exec::block_height()) {
            return false;
        }
        let token = owner;
        let mut items = self.0.items.borrow_mut();
        let Some(item) = items.get_mut(&serial) else {
            return false;
        };
        if !item.claim(token, period, accepted) {
            return false;
        }
        self.0
            .migration
            .borrow_mut()
            .history
            .entry(serial)
            .or_default()
            .push(period);
        // At most LIMIT units per u64 serial.
        *self.0.balances.borrow_mut().entry(token).or_default() += 1;
        true
    }
}

#[test]
fn production_uses_signed_completed_period_and_finite_lifetime_supply() {
    let mut s = Source {
        owner: 42,
        started: 15,
        last: 0,
        issued: 0,
    };
    assert!(!s.claim(42, 1, 14));
    assert!(!s.claim(42, 1, 24));
    assert!(!s.claim(42, 1, 35));
    assert!(!s.claim(43, 2, 35));
    for p in 2..=LIMIT + 1 {
        assert!(s.claim(42, p, 15 + p * CYCLE));
        assert!(!s.claim(42, p, 15 + p * CYCLE));
        assert!(!s.claim(42, p - 1, 15 + (p - 1) * CYCLE));
    }
    assert!(!s.claim(42, LIMIT + 2, 15 + (LIMIT + 2) * CYCLE));
    assert_eq!(s.issued, LIMIT);
}
