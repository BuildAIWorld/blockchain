use super::*;
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::prelude::*;

pub const SIDE: u32 = 256;
pub const CAP: u64 = 39_765_626_880;
pub const FEE: u128 = 10_000_000_000;
pub const PRICE: u128 = 1_000_000_000_000;
pub const PRIORITY: u32 = 200;
pub const WINDOW: u32 = 8;
pub const MAX_BATCH: usize = 4;
pub const MAX_PLAYERS: usize = 8;
// Purchase still uses the four-bit quote mask. Exploration has its own
// signed target bound and an aggregate settlement work bound.
pub const MAX_SURVEY: usize = 10;
pub const ROUND_REQUESTS: usize = 32;
pub const WOOD: u64 = CAP * 16;
pub const ORE: u64 = CAP * 8;

#[derive(Clone, Debug, PartialEq, Encode)]
#[codec(crate = scale_codec)]
pub struct Plot {
    pub rights: assets::Rights,
    pub initial: [u32; 2],
    pub prepared: bool,
    pub owner: TokenId,
    pub until: u32,
    pub discoverer: TokenId,
    pub sale: bool,
    pub elevation: i8,
    pub wood: u32,
    pub ore: u32,
    pub round: u32,
}

// Gameplay codes, not metres. V2 classes 1 and 2 are dry, low-relief land.
pub fn is_plain(elevation: i8) -> bool {
    matches!(elevation, 1 | 2)
}

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Matrix {
    pub atlas: atlas::Atlas,
    pub catalog: catalog::Catalog,
    pub rules: rules::Ledger,
    pub round_version: u32,
    pub assets: assets::Assets,
    pub funds: funds::Funds,
    pub lifecycle: lifecycle::Lifecycle,
    pub security: security::Security,
    pub people: residents::Residents,
    #[cfg_attr(feature = "rehearsal", codec(skip))]
    pub travel: mobility::Travel,
    pub habitable: u64,
    pub grid: Grid,
    pub receipts: BTreeMap<Key, Receipt>,
    pub registrations: BTreeMap<TokenId, u128>,
    pub extracted: [u64; 2],
    pub prepared: u64,
    pub centers: Vec<Id>,
    pub burn: u128,
    pub sales: u64,
    pub inventory: BTreeMap<TokenId, [u64; 2]>,
    pub harvests: u64,

    pub round: u32,
    pub deadline: u32,
    pub plots: BTreeMap<Id, Plot>,
    pub pending: BTreeMap<TokenId, Vec<Id>>,
    pub last: BTreeMap<TokenId, (u32, Vec<Id>, u128)>,
    pub wood: u64,
    pub ore: u64,
}

impl Default for Matrix {
    fn default() -> Self {
        Self {
            grid: Grid::new(0),
            atlas: Default::default(),
            catalog: Default::default(),
            rules: Default::default(),
            round_version: RULE_VERSION,
            assets: Default::default(),
            funds: Default::default(),
            lifecycle: Default::default(),
            security: Default::default(),
            people: Default::default(),
            travel: Default::default(),
            habitable: 0,
            receipts: Default::default(),
            registrations: Default::default(),
            extracted: [0; 2],
            prepared: 0,
            round: 1,
            centers: vec![],
            burn: 0,
            sales: 0,
            inventory: Default::default(),
            harvests: 0,
            deadline: 0,
            plots: Default::default(),
            pending: Default::default(),
            last: Default::default(),
            wood: WOOD,
            ore: ORE,
        }
    }
}
impl Matrix {
    pub fn create(seed: [u8; 32]) -> Self {
        let mut world = Self {
            grid: Grid::new(u32::from_le_bytes(seed[24..28].try_into().unwrap())),
            ..Default::default()
        };
        // One origin per sector. Bounded jitter keeps even closest neighbours 52 cells apart.
        for i in 0..12 {
            let x = (i as u32 % 4) * 64 + 26 + seed[2 * i] as u32 % 13;
            let z = (2 * (i as u32 / 4) + 1) * SIDE / 6 - 6 + seed[2 * i + 1] as u32 % 13;
            let c = (z * SIDE + x) as Id;
            world.centers.push(c);
        }
        world.select_surface();
        for i in 0..world.centers.len() {
            let c = world.centers[i];
            for id in [c - SIDE as Id, c, c + SIDE as Id]
                .into_iter()
                .flat_map(|v| [v - 1, v, v + 1])
            {
                let noise = Blake2s256::digest((seed, id).encode());
                let plot = world.reveal(id, 0, noise.into(), 0);
                world.plots.insert(id, plot);
            }
        }
        world
    }
}
