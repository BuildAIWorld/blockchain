// Compact discovery index. A bit only represents an immutable reveal. Never
// cache mutable ownership, stock, climate or permissions in this projection.
use crate::*;
type WalletOrder = (u64, ActorId, u128);
type Draw = Option<([u8; 32], u32)>;
type Journal = (u32, u32, u32, Vec<WalletOrder>, Draw);
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Atlas {
    #[cfg(test)]
    pub(crate) chunks: BTreeMap<(i32, i32), [u64; 64]>,
    pub(crate) rounds: Vec<Journal>,
    pub(crate) sealed: u32,
}

impl Atlas {
    pub(crate) fn journal(&self, round: u32) -> Option<&Journal> {
        self.rounds
            .get(round.checked_sub(self.sealed)?.checked_sub(1)? as usize)
    }
    #[cfg(test)]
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

impl Geography {
    // Persist pointers to the original signed orders, never the current
    // wallet. Expiration and successful settlement have the same audit trail.
    pub(crate) fn seal_round(&mut self, at: u32, draw: Draw) {
        let keys = self
            .registrations
            .iter()
            .map(|(&t, &(payer, n))| (t, payer, n))
            .collect();
        assert_eq!(
            self.atlas.sealed + self.atlas.rounds.len() as u32 + 1,
            self.round
        );
        self.atlas
            .rounds
            .push((self.deadline, at, self.round_version, keys, draw));
    }
    #[cfg(test)]
    pub(crate) fn draw(&self, round: u32) -> Draw {
        self.atlas.journal(round)?.4
    }
}

pub struct WorldAtlas<'a>(pub(crate) &'a World);
#[service]
impl WorldAtlas<'_> {
    #[export]
    pub fn closed_round(
        &self,
        round: u32,
    ) -> Option<(
        u32,
        u32,
        u32,
        Vec<(u64, ActorId, u128)>,
        Option<([u8; 32], u32)>,
    )> {
        let s = self.0.state.borrow();
        s.atlas.journal(round).cloned()
    }
    #[export]
    pub fn origin(&self) -> (u16, u16, u32, [u8; 32], u32) {
        (6, 4, self.0.origin.0, self.0.origin.1, self.0.origin.2)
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

#[cfg(all(test, not(feature = "rehearsal")))]
#[test]
fn atlas_scale_growth_per_chunk_and_closed_round() {
    let mut atlas = Atlas::default();
    let base = atlas.encode().len();
    atlas.mark(-1, 0);
    assert_eq!(atlas.encode().len() - base, 520);
    for x in -64..0 {
        for z in 0..64 {
            if (x, z) != (-1, 0) {
                atlas.mark(x, z);
            }
        }
    }
    assert_eq!(atlas.encode().len() - base, 520);
    atlas.mark(0, 0);
    assert_eq!(atlas.encode().len() - base, 1040);

    for count in [1, 8, 32] {
        let mut sample = Atlas::default();
        let orders = (1..=count)
            .map(|id| (id, ActorId::new([id as u8; 32]), 2))
            .collect();
        sample.rounds.push((8, 9, 1, orders, Some(([7; 32], 9))));
        // Three heights/version, vector count, draw and order references.
        assert_eq!(sample.encode().len() - base, 50 + 56 * count as usize);
    }
}
