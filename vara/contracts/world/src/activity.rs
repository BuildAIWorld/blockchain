// World orders accepted notices by local execution, independent of sender timestamps.
use crate::*;
use sampling::Hash;
type Notice = (u8, MessageId, Key, u64, u32, Hash);
pub(crate) type Entry = (u32, ActorId, u8, MessageId, Key, u64, u32, u32, Hash);
type Summary = (u8, u32, u32, u32, u32, Hash, u32, u32, Option<Hash>);
const VERSION: u8 = 2;
const LIMIT: usize = 64;

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub(crate) struct Activity {
    pub terms: (u32, u32, u32),
    rows: Vec<Entry>,
    digest: Hash,
    excess: u32,
    conflicts: u32,
    terrain: Option<Hash>,
}
impl Activity {
    fn summary(&self) -> Summary {
        let (open, end, rule) = self.terms;
        (
            VERSION,
            open,
            end,
            rule,
            self.rows.len() as u32,
            self.digest,
            self.excess,
            self.conflicts,
            self.terrain,
        )
    }
    fn page(&self, start: u32) -> Vec<Entry> {
        self.rows
            .iter()
            .skip(start as usize)
            .take(32)
            .copied()
            .collect()
    }
    pub(crate) fn insert(
        &mut self,
        from: ActorId,
        now: u32,
        (kind, id, key, who, at, result): Notice,
    ) -> bool {
        let (open, end, _) = self.terms;
        if at < open
            || at > now
            || now >= end
            || self.terrain.is_some()
            || who == 0
            || key.0 == ActorId::zero()
            || key.1 == 0
            || id == MessageId::zero()
            || result == [0; 32]
        {
            return false;
        }
        if let Some(old) = self
            .rows
            .iter()
            .find(|r| (r.1, r.2, r.3) == (from, kind, id))
        {
            if (old.4, old.5, old.6, old.8) != (key, who, at, result) {
                self.conflicts = self.conflicts.saturating_add(1);
            }
            return false;
        }
        if self.rows.len() == LIMIT {
            self.excess = self.excess.saturating_add(1);
            return false;
        }
        let row = (
            self.rows.len() as u32,
            from,
            kind,
            id,
            key,
            who,
            at,
            now,
            result,
        );
        self.digest =
            Blake2s256::digest((b"MAW/activity/2", self.digest, from, kind, id, result).encode())
                .into();
        self.rows.push(row);
        true
    }
    pub fn derive(&mut self, draw: Hash) -> Hash {
        let seed = Blake2s256::digest((b"MAW/terrain/37", draw, self.digest).encode()).into();
        self.terrain = Some(seed);
        seed
    }
}

fn allowed(peers: &[ActorId; 11], source: ActorId, kind: u8) -> bool {
    source != ActorId::zero()
        && match kind {
            1 => source == peers[manifest::RESIDENT],
            2..=4 => source == peers[manifest::LAND],
            _ => false,
        }
}
pub struct WorldActivity<'a>(pub &'a World);
#[service]
impl WorldActivity<'_> {
    #[export]
    pub fn record(&mut self, notice: (u8, MessageId, (ActorId, u128), u64, u32, [u8; 32])) -> bool {
        require_zero_value();
        let b = &self.0.binding;
        let source = msg::source();
        if !b.active() || !allowed(&b.manifest.peers, source, notice.0) {
            return false;
        }
        let now = exec::block_height();
        let mut s = self.0.state.borrow_mut();
        let t = s.round;
        now < s.deadline
            && s.samples
                .get_mut(&t)
                .is_some_and(|r| r.extra.insert(source, now, notice))
    }
    #[export]
    pub fn summary(
        &self,
        round: u32,
    ) -> Option<(u8, u32, u32, u32, u32, [u8; 32], u32, u32, Option<[u8; 32]>)> {
        self.0
            .state
            .borrow()
            .samples
            .get(&round)
            .map(|r| r.extra.summary())
    }
    #[export]
    pub fn entries(
        &self,
        round: u32,
        start: u32,
    ) -> Vec<(
        u32,
        ActorId,
        u8,
        MessageId,
        (ActorId, u128),
        u64,
        u32,
        u32,
        [u8; 32],
    )> {
        self.0
            .state
            .borrow()
            .samples
            .get(&round)
            .map(|r| r.extra.page(start))
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn notice(i: u8) -> Notice {
        (
            i % 4 + 1,
            MessageId::new([i; 32]),
            (ActorId::new([1; 32]), i as u128),
            2,
            10,
            [i; 32],
        )
    }
    #[test]
    fn order_metadata_does_not_reweight_activity() {
        let run = |delta: u32, order: [u8; 2]| {
            let mut a = Activity {
                terms: (9, 18 + delta, 1 + delta),
                ..Default::default()
            };
            for i in order {
                let mut n = notice(i);
                n.2.1 += u128::from(delta);
                n.3 += u64::from(delta);
                n.4 += delta;
                assert!(a.insert(ActorId::new([2; 32]), 11 + delta, n));
            }
            a.derive([3; 32])
        };
        assert_eq!(run(0, [1, 2]), run(1, [1, 2]));
        assert_ne!(run(0, [1, 2]), run(0, [2, 1]));
    }

    #[test]
    fn bound_roles_cutoff_replay_and_saturation() {
        let mut peers = [ActorId::zero(); 11];
        let land = ActorId::new([2; 32]);
        let resident = ActorId::new([3; 32]);
        peers[manifest::LAND] = land;
        peers[manifest::RESIDENT] = resident;
        for k in 0..=5 {
            assert_eq!(allowed(&peers, land, k), (2..=4).contains(&k));
            assert_eq!(allowed(&peers, resident, k), k == 1);
            assert!(!allowed(&peers, ActorId::new([4; 32]), k));
        }
        let mut a = Activity::default();
        assert!(!a.insert(land, 10, notice(1)));
        a.terms = (10, 18, 7);
        for (at, now) in [(9, 10), (11, 10), (17, 18), (17, 19)] {
            let mut n = notice(1);
            n.4 = at;
            assert!(!a.insert(land, now, n));
        }
        let mut n = notice(1);
        n.5 = [0; 32];
        assert!(!a.insert(land, 10, n));
        for i in 1..=65 {
            let from = if i % 4 == 0 { resident } else { land };
            assert_eq!(
                a.insert(from, if i <= 32 { 10 } else { 17 }, notice(i)),
                i <= 64
            );
            if i == 32 || i == 33 {
                assert_eq!(a.page(32).len(), (i - 32) as usize);
            }
        }
        let digest = a.digest;
        assert!(!a.insert(land, 17, notice(1)));
        let mut n = notice(1);
        n.5 = [3; 32];
        assert!(!a.insert(land, 17, n));
        assert_eq!((a.excess, a.conflicts, a.digest), (1, 1, digest));
        assert_eq!(a.page(0).len(), 32);
        assert_eq!(a.page(32)[31].0, 63);
        assert!(a.page(u32::MAX).is_empty());
        let full = a.derive([3; 32]);
        let mut empty = Activity {
            terms: a.terms,
            ..Default::default()
        };
        assert_ne!(full, empty.derive([3; 32]));
        assert_ne!(full, a.derive([4; 32]));
    }
}
