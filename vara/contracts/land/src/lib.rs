#![cfg_attr(target_arch = "wasm32", no_std)]
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
#[path = "../../action.rs"]
pub mod action;
mod assets;
#[path = "../../calls.rs"]
mod calls;
mod development;
mod estate;
#[path = "../../funds.rs"]
pub mod funds;
#[path = "../../identity_fee.rs"]
pub mod identity_fee;
mod inventory;
#[path = "../../lifecycle.rs"]
pub mod lifecycle;
#[path = "../../log.rs"]
mod log;
#[path = "../../manifest.rs"]
pub mod manifest;
mod map;
#[path = "../../obligation.rs"]
pub mod obligation;
mod operations;
mod purchase;
mod resources;
#[path = "../../rules.rs"]
pub mod rules;
#[cfg(feature = "metering")]
#[path = "../../sample_lock.rs"]
mod sample_lock;
#[path = "../../store.rs"]
pub mod store;
#[cfg(test)]
mod tests;
mod title;
mod trade;
use action::Recovery;
pub use estate::Estate;
use funds::{Key, Receipt, Settlement};
use manifest::{Binding, LAND, Registration, Spec, WORLD};
pub use map::{Delivery, Plot};
pub use operations::Operations;
use store::Store;
pub use trade::Trade;
type Owner = Land;
type Id = u64;
type TokenId = u64;
type TripData = ();
const MAX_BATCH: usize = 4;
const WOOD: u64 = 39_765_626_880 * 16;
const ORE: u64 = 39_765_626_880 * 8;
fn require_zero_value() {
    assert_eq!(msg::value(), 0)
}
#[derive(Default)]
struct State {
    purchases: Store<Key, purchase::Purchase>,
    plots: Store<Id, Plot>,
    conflicts: Store<Id, [u8; 32]>,
    sales: u64,
    burn: u128,
    prepared: u64,
    harvests: u64,
    delivered: [u64; 2],
    extracted: [u64; 2],
    inventory: inventory::Balances,
    assets: assets::Assets,
    rules: rules::Ledger,
    lifecycle: lifecycle::Lifecycle,
    funds: funds::Funds,
    #[cfg(feature = "metering")]
    pub probe: sample_lock::SampleLock,
    pub inflight: Store<Key, action::Request>,
    releases: Store<Key, (MessageId, u64, u32)>,
    receipts: Store<Key, Receipt>,
}
impl State {
    pub fn settle_by(&self) -> u32 {
        0
    }
}
pub struct Land {
    binding: Binding,
    state: cell::RefCell<State>,
}
#[program]
impl Land {
    pub fn new(spec: Spec) -> Self {
        Self {
            binding: Binding::new(spec, LAND),
            state: Default::default(),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn delivery(&self) -> Delivery<'_> {
        Delivery(self)
    }
    pub fn estate(&self) -> Estate<'_> {
        Estate(self)
    }
    pub fn operations(&self) -> Operations<'_> {
        Operations(self)
    }
    pub fn settlement(&self) -> Settlement<'_> {
        Settlement(self)
    }
    pub fn recovery(&self) -> Recovery<'_> {
        Recovery(self)
    }
    pub fn trade(&self) -> Trade<'_> {
        Trade(self)
    }
}
