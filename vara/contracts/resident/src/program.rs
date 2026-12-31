use collections::BTreeMap;
#[path = "../../shared/store.rs"]
pub mod store;
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};
use store::Store;
type KeyIndex<K> = BTreeMap<K, u64>;
mod access;
pub use access::Access;
#[path = "../../shared/activity_log.rs"]
mod activity_log;
mod birth;
#[path = "../../shared/calls.rs"]
mod calls;
mod census;
mod controller;
#[path = "../../shared/funds.rs"]
pub mod funds;
mod identity;
#[path = "../../shared/identity_fee.rs"]
mod identity_fee;
#[path = "../../shared/lifecycle.rs"]
pub mod lifecycle;
#[path = "../../shared/log.rs"]
mod log;
pub use activity_log::ActivityLog;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
mod payments;
mod profile;
#[path = "../../shared/rules.rs"]
pub mod rules;
mod security;
mod transfers;
mod validation;
pub use birth::Birth;
pub use census::Residents;
use funds::{Key, Receipt, Settlement};
pub use identity::ResidentIdentity;
use identity_fee::MODEL_COUNT;
use manifest::{Binding, RESIDENT, Registration, Spec};
use payments::schedule;
type Owner = Resident;
type TokenId = u64;
#[path = "../../shared/coordinates.rs"]
mod coordinates;
use coordinates::{CoordinateKey, Point, to_key, to_point};
type TripData = ();
fn require_zero_value() {
    assert_eq!(msg::value(), 0)
}
#[derive(Default)]
struct State {
    activity: activity_log::Journal,
    people: profile::Residents,
    security: security::Security,
    pending: Store<ActorId, birth::Application>,
    busy: access::Locks,
    funds: funds::Funds,
    receipts: Store<Key, Receipt>,
    rules: rules::Ledger,
    lifecycle: lifecycle::Lifecycle,
}
impl State {
    fn settle_by(&self) -> u32 {
        0
    }
}
pub struct Resident {
    binding: Binding,
    state: cell::RefCell<State>,
}
#[program]
impl Resident {
    pub fn new(spec: Spec) -> Self {
        let binding = Binding::new(spec, RESIDENT);
        let mut state = State::default();
        state.people.origins = vec![0; spec.9.0 as usize];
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
    pub fn residents(&self) -> Residents<'_> {
        Residents(self)
    }
    pub fn resident_identity(&self) -> ResidentIdentity<'_> {
        ResidentIdentity(self)
    }
    pub fn birth(&self) -> Birth<'_> {
        Birth(self)
    }
    pub fn settlement(&self) -> Settlement<'_> {
        Settlement(self)
    }
    pub fn access(&self) -> Access<'_> {
        Access(self)
    }
    pub fn activity_log(&self) -> ActivityLog<'_> {
        ActivityLog(self)
    }
}
