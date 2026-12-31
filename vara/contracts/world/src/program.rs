use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
#[path = "../../shared/action.rs"]
pub mod action;
mod activity;
mod archive;
pub use archive::WorldRecords;
#[path = "../../shared/partition_code.rs"]
mod partition_code;
pub use activity::WorldActivity;
mod atlas;
mod partitions;
#[path = "../../shared/region.rs"]
mod region;
pub use partitions::Partitions;
#[path = "../../shared/calls.rs"]
mod calls;
mod capacity;
#[path = "../../shared/funds.rs"]
pub mod funds;
#[path = "../../shared/identity_fee.rs"]
pub mod identity_fee;
#[path = "../../shared/land_policy.rs"]
#[allow(dead_code)]
mod land_policy;
#[path = "../../shared/lifecycle.rs"]
pub mod lifecycle;
#[path = "../../shared/limits.rs"]
mod limits;
#[path = "../../shared/log.rs"]
mod log;
mod mobility;
mod index;
use index::KeyIndex;
mod positions;
#[path = "../../shared/vault.rs"]
#[allow(dead_code)]
mod vault;
pub use positions::Positions;
mod placement;
#[path = "../../shared/rules.rs"]
pub mod rules;
mod social;
#[path = "../../shared/store.rs"]
pub mod store;
mod visit;
use action::Recovery;
use funds::{Key, Receipt, Settlement};

use store::Store;
mod delivery_stock;
pub use delivery_stock::Distribution;
mod exploration;
mod frontier;
mod rounds;
mod sampling;
mod stdiff;

pub use frontier::WorldExploration;
pub use mobility::WorldMobility;
pub use rounds::Rounds;

type Owner = World;
type State = Geography;
type TripData = mobility::Trip;
type TokenId = u64;
const MAX_SURVEY: usize = limits::HARD.0 as usize;
const DELIVERY_ROWS: usize = 32;
fn require_zero_value() {
    assert_eq!(msg::value(), 0)
}
pub use placement::Placement;
pub use social::Neighborhood;
mod generation;
mod geography;
mod grid;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
mod spatial;
mod terrain;
mod vertices;
pub use atlas::WorldAtlas;
pub use geography::GeographyView;
use geography::{Geography, Plot};
use grid::*;
use manifest::{Binding, Registration, Spec, WORLD};
pub use spatial::WorldGrid;

const SIDE: u32 = 256;
#[path = "../../shared/continent.rs"]
mod continent;
use continent::{CAP, ORE, WOOD};
fn is_plain(elevation: i8) -> bool {
    matches!(elevation, 1 | 2)
}
pub struct World {
    binding: Binding,

    state: cell::RefCell<Geography>,
}
#[program]
impl World {
    pub fn new(spec: Spec) -> Self {
        let binding = Binding::new(spec, WORLD);
        let mut state = Geography::unopened(manifest::centers(&spec.9));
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
    pub fn world_grid(&self) -> WorldGrid<'_> {
        WorldGrid(self)
    }
    pub fn partitions(&self) -> Partitions<'_> {
        Partitions(self)
    }
    pub fn world_atlas(&self) -> WorldAtlas<'_> {
        WorldAtlas(self)
    }
    pub fn geography(&self) -> GeographyView<'_> {
        GeographyView(self)
    }
    pub fn placement(&self) -> Placement<'_> {
        Placement(self)
    }
    pub fn neighborhood(&self) -> Neighborhood<'_> {
        Neighborhood(self)
    }
    pub fn mobility(&self) -> WorldMobility<'_> {
        WorldMobility(self)
    }
    pub fn exploration(&self) -> WorldExploration<'_> {
        WorldExploration(self)
    }
    pub fn rounds(&self) -> Rounds<'_> {
        Rounds(self)
    }
    pub fn settlement(&self) -> Settlement<'_> {
        Settlement(self)
    }
    pub fn recovery(&self) -> Recovery<'_> {
        Recovery(self)
    }
    pub fn distribution(&self) -> Distribution<'_> {
        Distribution(self)
    }
    pub fn world_activity(&self) -> WorldActivity<'_> {
        WorldActivity(self)
    }
    pub fn records(&self) -> WorldRecords<'_> {
        WorldRecords(self)
    }
    pub fn positions(&self) -> Positions<'_> {
        Positions(self)
    }
}
#[cfg(test)]
mod travel_tests;
