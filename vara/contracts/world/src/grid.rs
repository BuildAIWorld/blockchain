use crate::*;

#[path = "../../shared/coordinates.rs"]
pub mod coordinates;
pub use coordinates::{CoordinateKey, Point, coords, id, to_key, to_point};

pub fn to_points(keys: &[CoordinateKey]) -> Vec<Point> {
    keys.iter().copied().map(to_point).collect()
}

pub fn neighbors(i: CoordinateKey) -> impl Iterator<Item = CoordinateKey> {
    coords(i).into_iter().flat_map(adjacent)
}

pub(crate) fn adjacent((x, z): (i32, i32)) -> [CoordinateKey; 4] {
    [id(x - 1, z), id(x + 1, z), id(x, z - 1), id(x, z + 1)]
}

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Grid {
    pub side: u32,
    pub revealed: u64,
}
impl Grid {
    pub fn new() -> Self {
        Self {
            side: SIDE,
            revealed: 0,
        }
    }
    // The gate controls the coordinate domain and continent cap.
    // Geography::eligible also requires a shared edge with a revealed plot.
    pub fn active(&self, i: CoordinateKey) -> bool {
        self.revealed < CAP && coords(i).is_some()
    }
    pub fn record(&mut self, i: CoordinateKey) -> (i32, i32) {
        assert!(self.revealed < CAP);
        let (x, z) = coords(i).unwrap();
        self.side = self.side.max(2 * (-x).max(x + 1).max(-z).max(z + 1) as u32);
        self.revealed += 1;
        (x, z)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expansion_beyond_genesis_bounds_requires_only_valid_coordinates_and_cap() {
        let mut g = Grid::new();
        for p in [(-129, 0), (128, 0), (0, -129), (0, 128)] {
            let i = id(p.0, p.1);
            assert_eq!(coords(i), Some(p));
            assert!(g.active(i));
            assert_eq!(g.record(i), p);
        }
        assert_eq!(g.side, 258);
        assert!(!g.active(1u64 << 40));
        assert!(!g.active(neighbors(id(524287, 0)).nth(1).unwrap()));
        assert!(!g.active(neighbors(id(-524288, 0)).next().unwrap()));
    }
}
