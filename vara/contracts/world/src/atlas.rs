// Active round journals. Region programs own the discovery bitmaps.
use crate::*;
type WalletOrder = (u64, ActorId, u128);
type Draw = Option<([u8; 32], u32)>;
type Journal = (u32, u32, u32, Vec<WalletOrder>, Draw);
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Atlas {
    pub(crate) rounds: Vec<Journal>,
    pub(crate) sealed: u32,
}

impl Atlas {
    pub(crate) fn journal(&self, round: u32) -> Option<&Journal> {
        self.rounds
            .get(round.checked_sub(self.sealed)?.checked_sub(1)? as usize)
    }
}

impl Geography {
    fn begin_genesis(&mut self, now: u32) -> bool {
        if self.round != 0 || self.grid.revealed != 0 || now > u32::MAX - 10 {
            return false;
        }
        if self.samples.is_empty() {
            self.samples.push((0, Default::default()));
        }
        let r = &mut self.samples[0].1;
        if self.deadline != 0
            && (now <= self.deadline + 2 || (r.first.is_some() && r.last.is_some()))
        {
            return false;
        }
        self.deadline = now + 8;
        *r = Default::default();
        r.extra.terms = (now, self.deadline, 0);
        true
    }
    // Persist pointers to the original signed orders, never the current
    // wallet. Expiration and successful settlement have the same audit trail.
    pub(crate) fn seal_round(&mut self, at: u32, draw: Draw) {
        let keys = self
            .registrations
            .0
            .iter()
            .map(|&(t, (payer, n))| (t, payer, n))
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
    pub fn origin(&self) -> (u16, u16) {
        (7, 5)
    }

    #[export]
    pub fn begin(&mut self) -> bool {
        require_zero_value();
        if !self.0.binding.active()
            || !self
                .0
                .state
                .borrow_mut()
                .begin_genesis(exec::block_height())
        {
            return false;
        }
        rounds::schedule(0, 8);
        true
    }
}

#[test]
fn nine_sites_across_seams_only_stage_immutable_initial_cells() {
    let mut s = Geography::create([0; 32]);
    s.stage(0);
    assert_eq!(s.grid.revealed, 81);
    assert_eq!(s.regions.pending.len(), 81);
    assert!(s.regions.pending.windows(2).all(|w| w[0] < w[1]));
    for &key in &s.regions.pending {
        assert_eq!(s.plots[&key].round, 0);
        assert_eq!(s.plots[&key].discoverer, 0);
        assert_eq!(s.plots[&key].until, 0);
    }
}

#[test]
fn atlas_scale_growth_per_closed_round() {
    let base = Atlas::default().encode().len();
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

#[test]
fn only_missing_samples_can_restart_genesis() {
    let mut s = Geography::unopened(&[(0, 0)]);
    assert!(!s.open_round(2));
    assert!(s.begin_genesis(2));
    assert!(!s.begin_genesis(12));
    assert_eq!(s.expire_round(0, 100), None);
    assert!(s.begin_genesis(13));
    let r = s.sample_mut(0).unwrap();
    r.first = Some((21, 18, [7; 32]));
    r.last = Some((23, 20, [8; 32]));
    r.sealed_ms = sampling::GENESIS + 3000;
    assert!(!s.begin_genesis(24));
    let r = s.sample_mut(0).unwrap();
    let proof = |r: &mut sampling::Record| {
        r.finish(
            [0; 32],
            0,
            21,
            4,
            [[9; 16]; 3],
            200,
            8,
            sampling::GENESIS + 12000,
        )
    };
    let (_, seed, _) = proof(r).unwrap();
    assert!(proof(r).is_none());
    s.generate(seed);
    s.stage(0);
    assert!(!s.begin_genesis(300));
    assert_eq!(s.regions.pending.len(), 9);
    assert_eq!(
        s.regions
            .pending
            .iter()
            .map(|&k| region::region(k))
            .collect::<collections::BTreeSet<_>>()
            .len(),
        4
    );
}
