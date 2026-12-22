// Compact discovery index. A bit only represents an immutable reveal. Never
// cache mutable ownership, stock, climate or permissions in this projection.
use crate::*;
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Atlas {
    chunks: BTreeMap<(i32, i32), [u64; 64]>,
}

impl Atlas {
    pub fn mark(&mut self, x: i32, z: i32) {
        let rows = self
            .chunks
            .entry((x.div_euclid(64), z.div_euclid(64)))
            .or_insert([0; 64]);
        let row = &mut rows[z.rem_euclid(64) as usize];
        let bit = 1u64 << x.rem_euclid(64);
        assert_eq!(*row & bit, 0);
        *row |= bit;
    }
}

pub struct WorldAtlas<'a>(pub(crate) &'a World);
#[service]
impl WorldAtlas<'_> {
    #[export]
    pub fn chunk(&self, x: i32, z: i32) -> Option<Vec<u64>> {
        if !(-8192..8192).contains(&x) || !(-8192..8192).contains(&z) {
            return None;
        }
        let state = self.0.state.borrow();
        Some(state.atlas.chunks.get(&(x, z)).unwrap_or(&[0; 64]).to_vec())
    }
    #[export]
    pub fn origin(&self) -> (u16, u16, u32, [u8; 32], u32, u32) {
        let s = self.0.state.borrow();
        (
            3,
            1,
            self.0.origin.0,
            self.0.origin.1,
            self.0.origin.2,
            s.grid.seed,
        )
    }
}

#[cfg(not(feature = "rehearsal"))]
#[test]
fn seam_index_counts_only_reveals_and_cannot_mirror_negative_cells() {
    let mut a = Atlas::default();
    for p in [
        -524288, -1025, -1024, -65, -64, -1, 0, 63, 64, 1023, 1024, 524287,
    ] {
        a.mark(p, p);
        assert_ne!(
            a.chunks[&(p >> 6, p >> 6)][(p & 63) as usize] & (1u64 << (p & 63)),
            0
        );
    }
    let m = Geography::create([0; 32]);
    assert_eq!(
        m.atlas
            .chunks
            .values()
            .flatten()
            .map(|b| b.count_ones())
            .sum::<u32>(),
        108
    );
    for &p in m.plots.keys() {
        let (x, z) = coords(p).unwrap();
        assert_ne!(
            m.atlas.chunks[&(x >> 6, z >> 6)][(z & 63) as usize] & (1u64 << (x & 63)),
            0
        );
    }
}
