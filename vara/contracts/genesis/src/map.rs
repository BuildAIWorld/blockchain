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
pub const WOOD: u64 = CAP * 16;
pub const ORE: u64 = CAP * 8;

#[derive(Clone, Debug, PartialEq)]
pub struct Plot {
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

// Water is at or below zero. Ridges begin at elevation three.
pub fn is_plain(elevation: i8) -> bool {
    matches!(elevation, 1 | 2)
}

pub struct Matrix {
    pub people: residents::Residents,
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
    pub evidence: BTreeMap<u32, ([u8; 32], u32)>,
}

impl Default for Matrix {
    fn default() -> Self {
        Self {
            grid: Grid::new(0),
            people: Default::default(),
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
            evidence: Default::default(),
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
            for id in [c - SIDE as Id, c, c + SIDE as Id]
                .into_iter()
                .flat_map(|v| [v - 1, v, v + 1])
            {
                let noise = Blake2s256::digest((seed, id).encode());
                let wood = 4 + noise[0] as u32 % 20;
                let ore = 1 + noise[1] as u32 % 8;
                world.grid.record(id);
                let elevation = 1 + (noise[2] % 3) as i8;
                world.habitable += is_plain(elevation) as u64;
                world.wood -= wood as u64;
                world.ore -= ore as u64;
                world.plots.insert(
                    id,
                    Plot {
                        initial: [wood, ore],
                        prepared: false,
                        discoverer: 0,
                        owner: 0,
                        until: 0,
                        sale: true,
                        elevation,
                        wood,
                        ore,
                        round: 0,
                    },
                );
            }
        }
        world
    }
}
