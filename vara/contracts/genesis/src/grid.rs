use super::*;

pub type Id = u64;
pub type Chunk = (i32, i32);
const STRIDE: u64 = 1 << 20;
const OFFSET: i32 = 1 << 19;

// Preserve every v1 ID. External coordinates have a single canonical encoding.
pub fn id(x: i32, z: i32) -> Id {
    // Keep the four mask bits aligned even where a neighbour cannot be encoded.
    if !(-524288..524288).contains(&x) || !(-524288..524288).contains(&z) {
        return Id::MAX;
    }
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
pub fn neighbors(i: Id) -> impl Iterator<Item = Id> {
    coords(i)
        .into_iter()
        .flat_map(|(x, z)| [id(x - 1, z), id(x + 1, z), id(x, z - 1), id(x, z + 1)])
}

const GENESIS: u64 = SIDE as u64 * SIDE as u64;

pub struct Grid {
    pub seed: u32,
    pub side: u32,
    pub revealed: u64,
}
impl Grid {
    pub fn new(seed: u32) -> Self {
        Self {
            seed,
            side: SIDE,
            revealed: 0,
        }
    }
    // The gate controls the coordinate domain. Matrix::eligible also requires
    // a shared edge with a plot revealed before the current round.
    pub fn active(&self, i: Id) -> bool {
        self.revealed < CAP && (i < GENESIS || (self.revealed >= GENESIS && coords(i).is_some()))
    }
    pub fn count(&self) -> u64 {
        if self.revealed < GENESIS {
            GENESIS
        } else {
            CAP
        }
    }
    pub fn record(&mut self, i: Id) {
        assert!(self.active(i));
        let (x, z) = coords(i).unwrap();
        self.side = self.side.max(2 * (-x).max(x + 1).max(-z).max(z + 1) as u32);
        self.revealed += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_complete_genesis_opens_all_directions() {
        let mut g = Grid::new(42);
        for i in 0..GENESIS {
            assert!(!g.active(id(-129, 0)));
            g.record(i);
        }
        assert_eq!(g.count(), CAP);
        for p in [(-129, 0), (128, 0), (0, -129), (0, 128)] {
            let i = id(p.0, p.1);
            assert_eq!(coords(i), Some(p));
            g.record(i);
        }
        assert_eq!(g.side, 258);
        assert!(!g.active(65536 + OFFSET as u64 * STRIDE + OFFSET as u64));
        assert!(!g.active(neighbors(id(524287, 0)).nth(1).unwrap()));
        assert!(!g.active(neighbors(id(-524288, 0)).next().unwrap()));
    }
}
