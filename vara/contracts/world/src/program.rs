use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{gstd::exec, prelude::*};
mod atlas;
#[path = "../../field.rs"]
mod field;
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
}
