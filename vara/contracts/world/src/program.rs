use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
#[path = "../../action.rs"]
pub mod action;
mod atlas;
#[path = "../../calls.rs"]
mod calls;
#[path = "../../funds.rs"]
pub mod funds;
#[path = "../../identity_fee.rs"]
pub mod identity_fee;
#[path = "../../lifecycle.rs"]
pub mod lifecycle;
#[path = "../../log.rs"]
mod log;
mod mobility;
mod placement;
#[path = "../../rules.rs"]
pub mod rules;
#[cfg(feature = "metering")]
#[path = "../../sample_lock.rs"]
mod sample_lock;
mod social;
#[path = "../../store.rs"]
pub mod store;
mod visit;
use action::Recovery;
use funds::{Key, Receipt, Settlement};
use sails_rs::meta::{ProgramMeta, SailsMessageHeader, ServiceMeta};
use store::Store;
#[cfg(not(feature = "colocated"))]
mod delivery_stock;
#[cfg(not(feature = "colocated"))]
pub use delivery_stock::Distribution;
#[cfg(feature = "colocated")]
include!("colocated.rs");
mod exploration;
mod frontier;
mod rounds;
mod sampling;
pub use frontier::WorldExploration;
pub use mobility::WorldMobility;
pub use rounds::Rounds;
type Owner = World;
type State = Geography;
type TripData = mobility::Trip;
type TokenId = u64;
const MAX_PLAYERS: usize = 8;
const MAX_SURVEY: usize = 10;
const ROUND_REQUESTS: usize = 32;
fn require_zero_value() {
    assert_eq!(msg::value(), 0)
}
pub use placement::Placement;
pub use social::Neighborhood;
#[cfg(test)]
#[path = "../../field.rs"]
mod field;
mod generation;
mod geography;
mod grid;
#[path = "../../manifest.rs"]
pub mod manifest;
mod spatial;
mod terrain;
pub use atlas::WorldAtlas;
pub use geography::GeographyView;
use geography::{Geography, Plot};
use grid::*;
use manifest::{Binding, Registration, Spec, WORLD};
pub use spatial::WorldGrid;
pub use terrain::WorldSurface;

const SIDE: u32 = 256;
const CAP: u64 = 39_765_626_880;
const WOOD: u64 = CAP * 16;
const ORE: u64 = CAP * 8;
fn is_plain(elevation: i8) -> bool {
    matches!(elevation, 1 | 2)
}
pub struct World {
    binding: Binding,
    origin: (u32, [u8; 32], u32),
    state: cell::RefCell<Geography>,
}
// Select the complete service set before Sails derives its dispatch table.
macro_rules! compose {
    ($($name:ident => $service:ident),+) => {
        #[program]
        impl World {
            pub fn new(spec: Spec) -> Self {
                let binding = Binding::new(spec, WORLD);
                let (seed, source) = exec::random(exec::program_id().into()).expect("genesis seed");
                Self {
                    binding,
                    origin: (exec::block_height(), seed, source),
                    state: cell::RefCell::new(Geography::create(seed)),
                }
            }
            pub fn registration(&self) -> Registration<'_> {
                Registration(&self.binding)
            }
            pub fn world_grid(&self) -> WorldGrid<'_> {
                WorldGrid(self)
            }
            pub fn world_surface(&self) -> WorldSurface<'_> {
                WorldSurface(self)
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
            $(pub fn $name(&self) -> $service<'_> { $service(self) })+
        }
    }
}
#[cfg(feature = "colocated")]
compose!(estate => Estate, operations => Operations);
#[cfg(not(feature = "colocated"))]
compose!(distribution => Distribution);
#[cfg(test)]
mod travel_tests;
