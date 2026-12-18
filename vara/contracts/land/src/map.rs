use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::prelude::*;

pub const WIDTH: u16 = 21;
pub const HEIGHT: u16 = 17;
pub const FULL: u128 = 10_000_000_000_000;
pub const PUBLIC: u128 = 2_000_000_000_000;
pub const MAX_BATCH: usize = 4;
pub const WINDOW: u32 = 12;
const MAX_PLAYERS: usize = 8;
const WOOD: u16 = 2400;
const ORE: u16 = 1800;

// Stable row-major indices, local to each country. Genesis is a protected commons.
pub fn xy(id: u16) -> (i32, i32) {
    ((id % WIDTH) as i32 - 10, (id / WIDTH) as i32 - 8)
}
pub fn origin(id: u16) -> bool {
    let (x, z) = xy(id);
    25 * x * x + 49 * z * z <= 1225
}
fn neighbors(id: u16) -> impl Iterator<Item = u16> {
    let (x, z) = xy(id);
    [(x + 1, z), (x - 1, z), (x, z + 1), (x, z - 1)]
        .into_iter()
        .filter(|(a, b)| a.abs() <= 10 && b.abs() <= 8)
        .map(|(a, b)| ((b + 8) * WIDTH as i32 + a + 10) as u16)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Plot {
    pub discoverer: ActorId,
    pub private: bool,
    pub elevation: i8,
    pub wood: u16,
    pub ore: u16,
    pub round: u32,
}

pub struct Country {
    pub round: u32,
    pub deadline: u32,
    pub plots: BTreeMap<u16, Plot>,
    pub pending: BTreeMap<ActorId, Vec<u16>>,
    pub last: BTreeMap<ActorId, (u32, Vec<u16>, u128)>,
    pub wood: u16,
    pub ore: u16,
    pub evidence: BTreeMap<u32, ([u8; 32], u32)>,
}

impl Default for Country {
    fn default() -> Self {
        Self {
            round: 1,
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
impl Country {
    pub fn eligible(&self, id: u16) -> bool {
        id < WIDTH * HEIGHT
            && !origin(id)
            && !self.plots.contains_key(&id)
            && neighbors(id).any(|i| origin(i) || self.plots.contains_key(&i))
    }

    pub fn accept(&self, owner: ActorId, round: u32, now: u32, ids: Vec<u16>) -> Vec<u16> {
        if round != self.round
            || (self.deadline != 0 && now >= self.deadline)
            || self.pending.len() >= MAX_PLAYERS
            || self.pending.contains_key(&owner)
            || ids.len() > MAX_BATCH
        {
            return vec![];
        }
        let mut cells: Vec<_> = ids.into_iter().filter(|id| self.eligible(*id)).collect();
        cells.sort_unstable();
        cells.dedup();
        cells
    }

    // Every plot in a round samples the same pre-round neighbors.
    fn reveal(&self, id: u16, owner: ActorId, noise: [u8; 32]) -> Plot {
        let mut heights = Vec::new();
        for n in neighbors(id) {
            if origin(n) {
                heights.push(1i8)
            } else if let Some(p) = self.plots.get(&n) {
                heights.push(p.elevation)
            }
        }
        let low = *heights.iter().min().unwrap();
        let high = *heights.iter().max().unwrap();
        let average = heights.iter().map(|h| *h as i32).sum::<i32>() / heights.len() as i32;
        let (x, z) = xy(id);
        // The northern ridge carries more ore, southern lowlands tend towards sea.
        let ridge = z >= 3 && x.abs() <= 6;
        let step = match noise[0] as i16 + if ridge { 30 } else { 0 } {
            0..=37 => -2,
            38..=97 => -1,
            98..=181 => 0,
            182..=239 => 1,
            _ => 2,
        };
        let elevation = ((average + step) as i8)
            .clamp(-3, 4)
            .clamp((high - 2).min(low + 2), (low + 2).max(high - 2));
        let private = elevation > 0 && noise[1] >= 36;
        let wood = if elevation <= 0 {
            0
        } else {
            (noise[2] as u16 % 11 + 1) * if elevation <= 2 { 3 } else { 1 }
        };
        let ore = (noise[3] as u16 % 8) * if ridge || elevation >= 3 { 4 } else { 1 };
        Plot {
            discoverer: owner,
            private,
            elevation,
            wood,
            ore,
            round: self.round,
        }
    }

    pub fn settle(&mut self, seed: [u8; 32], source_height: u32) -> (u128, Vec<(ActorId, u128)>) {
        let mut entrants = BTreeMap::<u16, Vec<ActorId>>::new();
        for (&owner, ids) in &self.pending {
            for id in ids {
                entrants.entry(*id).or_default().push(owner)
            }
        }
        let mut charges = BTreeMap::<ActorId, u128>::new();
        let mut results = Vec::new();
        for (id, players) in entrants {
            let digest = |domain: u8| -> [u8; 32] {
                Blake2s256::digest((domain, seed, self.round, id).encode()).into()
            };
            // At most eight candidates. Reject the uneven tail rather than biasing a slot.
            let n = players.len();
            let mut draw = digest(0);
            let winner = loop {
                if let Some(v) = draw.iter().map(|v| *v as usize).find(|v| *v < 256 / n * n) {
                    break players[v % n];
                }
                draw = Blake2s256::digest(draw).into();
            };
            let mut plot = self.reveal(id, winner, digest(1));
            plot.wood = plot.wood.min(self.wood);
            plot.ore = plot.ore.min(self.ore);
            self.wood -= plot.wood;
            self.ore -= plot.ore;
            *charges.entry(winner).or_default() += if plot.private { FULL } else { PUBLIC };
            results.push((id, plot));
        }
        self.plots.extend(results);
        self.evidence.insert(self.round, (seed, source_height));
        let mut refunds = Vec::new();
        let mut revenue = 0;
        for (owner, ids) in mem::take(&mut self.pending) {
            let paid = charges.get(&owner).copied().unwrap_or(0);
            revenue += paid;
            refunds.push((owner, FULL * ids.len() as u128 - paid));
            self.last.insert(owner, (self.round, ids, paid));
        }
        self.round += 1;
        self.deadline = 0;
        (revenue, refunds)
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
