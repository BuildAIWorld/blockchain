#![cfg_attr(target_arch = "wasm32", no_std)]
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
#[path = "../../shared/action.rs"]
pub mod action;
#[path = "../../shared/activity_log.rs"]
mod activity_log;
mod assets;
#[path = "../../shared/calls.rs"]
mod calls;
mod development;
mod estate;
#[path = "../../shared/funds.rs"]
pub mod funds;
#[path = "../../shared/identity_fee.rs"]
pub mod identity_fee;
mod inventory;
#[path = "../../shared/lifecycle.rs"]
pub mod lifecycle;
#[path = "../../shared/log.rs"]
mod log;
pub use activity_log::ActivityLog;
mod archive;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
mod map;
#[path = "../../shared/partition_code.rs"]
mod partition_code;
#[path = "../../shared/region.rs"]
#[allow(dead_code)]
mod region;
mod shards;
pub use archive::Records;
#[path = "../../shared/vault.rs"]
#[allow(dead_code)]
mod vault;
pub use shards::Ledger;
#[path = "../../shared/obligation.rs"]
pub mod obligation;
mod operations;
mod purchase;
mod resources;
#[path = "../../shared/rules.rs"]
pub mod rules;
#[path = "../../shared/store.rs"]
pub mod store;
#[cfg(test)]
mod tests;
mod title;
mod trade;
use action::Recovery;
pub use estate::Estate;
use funds::{Key, Receipt, Settlement};
use manifest::{Binding, LAND, Registration, Spec, WORLD};
pub use map::Delivery;
use map::Facts;
pub use operations::Operations;
use store::Store;
type KeyIndex<K> = BTreeMap<K, u64>;
pub use trade::Trade;
type Owner = Land;
#[path = "../../shared/coordinates.rs"]
mod coordinates;
use coordinates::{CoordinateKey, Point, to_key, to_point};
type TokenId = u64;
type TripData = ();
#[path = "../../shared/land_policy.rs"]
#[allow(dead_code)]
mod land_policy;
#[path = "../../shared/limits.rs"]
mod limits;
const MAX_PURCHASE: usize = limits::HARD.3 as usize;
const MAX_BATCH: usize = 4;
#[path = "../../shared/continent.rs"]
mod continent;
use continent::{ORE, WOOD};
fn require_zero_value() {
    assert_eq!(msg::value(), 0)
}
#[derive(Default)]
struct State {
    activity: activity_log::Journal<archive::Activities>,
    purchases: Store<Key, purchase::Purchase>,
    issued: map::Issued,
    shards: shards::Journal,
    archive: archive::Directory,
    titles: BTreeMap<CoordinateKey, title::Title>,
    touched: u64,
    sales: u64,
    burn: u128,
    prepared: u64,
    assets: assets::Assets,
    rules: rules::Ledger,
    lifecycle: lifecycle::Lifecycle,
    funds: funds::Funds,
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
        let binding = Binding::new(spec, LAND);
        let mut state = State::default();
        state.rules.configure_survey(spec.10);
        state.lifecycle.configure(
            binding.manifest.peers[manifest::GOVERNANCE],
            binding.manifest.lifecycle_timing(),
        );
        Self {
            binding,
            state: cell::RefCell::new(state),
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
    pub fn activity_log(&self) -> ActivityLog<'_> {
        ActivityLog(self)
    }
    pub fn ledger(&self) -> Ledger<'_> {
        Ledger(self)
    }
    pub fn records(&self) -> Records<'_> {
        Records(self)
    }
}
