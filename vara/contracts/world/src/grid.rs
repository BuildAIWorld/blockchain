use crate::*;

#[path = "../../shared/coordinates.rs"]
pub mod coordinates;
pub use coordinates::{Id, coords, id};

pub fn neighbors(i: Id) -> impl Iterator<Item = Id> {
    coords(i)
        .into_iter()
        .flat_map(|(x, z)| [id(x - 1, z), id(x + 1, z), id(x, z - 1), id(x, z + 1)])
}

#[derive(Encode)]
#[codec(crate = scale_codec)]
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
    // The gate controls the coordinate domain and continent cap.
    // Geography::eligible also requires a shared edge with a revealed plot.
    pub fn active(&self, i: Id) -> bool {
        self.revealed < CAP && coords(i).is_some()
    }
    pub fn count(&self) -> u64 {
        CAP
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
    fn expansion_beyond_genesis_bounds_requires_only_valid_coordinates_and_cap() {
        let mut g = Grid::new(42);
        assert_eq!(g.count(), CAP);
        for p in [(-129, 0), (128, 0), (0, -129), (0, 128)] {
            let i = id(p.0, p.1);
            assert_eq!(coords(i), Some(p));
            assert!(g.active(i));
            g.record(i);
        }
        assert_eq!(g.side, 258);
        assert!(!g.active(65536 + (1u64 << 39) + (1u64 << 19)));
        assert!(!g.active(neighbors(id(524287, 0)).nth(1).unwrap()));
        assert!(!g.active(neighbors(id(-524288, 0)).next().unwrap()));
    }
}
