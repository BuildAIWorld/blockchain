use super::*;
use collections::BTreeSet;

pub type Id = u64;
pub type Chunk = (i32, i32);
const SIZE: i32 = 64;
const ROWS: i32 = 3000;
const AREA: u64 = 4096;
const STRIDE: u64 = 1 << 20;
const OFFSET: i32 = 1 << 19;

// Preserve every v1 ID. External coordinates have a single canonical encoding.
pub fn id(x: i32, z: i32) -> Id {
    if (-128..128).contains(&x) && (-128..128).contains(&z) {
        ((z + 128) * 256 + x + 128) as Id
    } else {
        65536 + (z + OFFSET) as u64 * STRIDE + (x + OFFSET) as u64
    }
}
pub fn coords(i: Id) -> Option<Chunk> {
    if i < 65536 {
        return Some(((i % 256) as i32 - 128, (i / 256) as i32 - 128));
    }
    let k = i - 65536;
    if k >= STRIDE * STRIDE {
        return None;
    }
    let p = ((k % STRIDE) as i32 - OFFSET, (k / STRIDE) as i32 - OFFSET);
    (id(p.0, p.1) == i).then_some(p)
}
fn chunk(i: Id) -> Option<Chunk> {
    coords(i).map(|(x, z)| (x.div_euclid(SIZE), z.div_euclid(SIZE)))
}
fn adjacent((x, z): Chunk) -> [Chunk; 4] {
    [(x - 1, z), (x + 1, z), (x, z - 1), (x, z + 1)]
}
pub fn neighbors(i: Id) -> impl Iterator<Item = Id> {
    coords(i)
        .into_iter()
        .flat_map(adjacent)
        .map(|(x, z)| id(x, z))
}

// Paired latitudes trade equal widths. Every row crosses x=0, so no isolated islands.
fn bounds(seed: u32, z: i32) -> (i32, i32) {
    let row = z + ROWS / 2;
    let total = (CAP / AREA) as i32;
    let distance = if z < 0 { -z - 1 } else { z };
    let band = distance.min(ROWS / 2 - 1 - distance);
    let jitter = seed
        .wrapping_add((band / 12) as u32)
        .wrapping_mul(2654435761)
        >> 24;
    let taper = 1300 - band * 2 + jitter as i32;
    let width = total / ROWS
        + i32::from(row < total % ROWS)
        + if distance < ROWS / 4 { taper } else { -taper };
    let shift = ((seed ^ (row / 16) as u32).wrapping_mul(2246822519) >> 24) as i32 - 128;
    let start = shift - width / 2;
    (start, start + width)
}
pub struct Grid {
    pub seed: u32,
    pub open: BTreeMap<Chunk, u32>,
    candidates: BTreeSet<Chunk>,
    pub side: u32,
}
impl Grid {
    pub fn new(seed: u32) -> Self {
        let mut open = BTreeMap::new();
        for x in -2..2 {
            for z in -2..2 {
                open.insert((x, z), 0);
            }
        }
        Self {
            seed,
            open,
            candidates: BTreeSet::new(),
            side: SIDE,
        }
    }
    pub fn active(&self, i: Id) -> bool {
        chunk(i).is_some_and(|p| self.open.contains_key(&p))
    }
    pub fn count(&self) -> u64 {
        self.open.len() as u64 * AREA
    }
    pub fn record(&mut self, i: Id) {
        let p = chunk(i).unwrap();
        let n = self.open.get_mut(&p).unwrap();
        *n += 1;
        if *n == 2663 {
            // ceil(65% of 4096)
            for c @ (x, z) in adjacent(p) {
                if !(-ROWS / 2..ROWS / 2).contains(&z) || self.open.contains_key(&c) {
                    continue;
                }
                let (lo, hi) = bounds(self.seed, z);
                if (lo..hi).contains(&x) {
                    self.candidates.insert(c);
                }
            }
        }
    }
    pub fn expand(&mut self, revealed: u64) {
        if revealed * 10 < self.count() * 7 {
            return;
        }
        for _ in 0..4 {
            let Some((x, z)) = self.candidates.pop_first() else {
                break;
            };
            self.open.insert((x, z), 0);
            self.side = self
                .side
                .max(128 * (-x).max(x + 1).max(-z).max(z + 1) as u32);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mask_and_crossing() {
        for seed in [0, 37, u32::MAX] {
            let mut area = 0;
            for z in -1500..1500 {
                let (a, b) = bounds(seed, z);
                assert!(a < 0 && b > 0);
                area += (b - a) as u64 * AREA;
            }
            assert_eq!(area, CAP);
        }
        let mut g = Grid::new(1);
        assert!(!g.active(id(-129, 0)));
        for j in 0..2663 {
            g.record(id(-128 + j % 64, j / 64));
        }
        g.expand(45875);
        assert_eq!(g.count(), 65536);
        g.expand(45876);
        assert!(g.active(id(-129, 0)));
        assert_eq!(g.count(), 69632);
        assert!(neighbors(id(-128, 0)).any(|i| i == id(-129, 0)));
        assert_eq!(coords(id(128, -129)), Some((128, -129)));
        assert_eq!(coords(65536 + OFFSET as u64 * (STRIDE + 1)), None);
        assert_eq!(coords(u64::MAX), None);
    }
}
