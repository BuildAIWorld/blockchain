// The journey digest excludes survey registration, including travel-and-register.
// Successful non-travel actions enter the terrain seed separately, via Activity.
use crate::*;
pub type Hash = [u8; 32];
pub type Sample = (u32, u32, Hash); // execution block, runtime source, output
pub type Event = (MessageId, u32, u64, u64, u64, u128); // source, height, token, revision, end, fare

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Record {
    pub(crate) extra: activity::Activity,
    pub activity: Vec<Event>,
    pub digest: Hash,
    pub first: Option<Sample>,
    pub last: Option<Sample>,
}
impl Record {
    pub fn add(&mut self, event: Event) {
        let (start, end, _) = self.extra.terms;
        if event.1 < start || event.1 >= end || self.activity.iter().any(|e| e.0 == event.0) {
            return;
        }
        self.digest = Blake2s256::digest((self.digest, event.0).encode()).into();
        self.activity.push(event);
    }
    pub fn finish(
        &mut self,
        world: Hash,
        round: u32,
        now: u32,
        grace: u32,
    ) -> Option<(Hash, Hash, u32)> {
        let (start, reveal, _) = self.extra.terms;
        let first = self.first?;
        let last = self.last?;
        if first.0 != start
            || last.0.checked_add(1)? != reveal
            || first.0 >= last.0
            || first.2 == [0; 32]
            || last.2 == [0; 32]
            || self.extra.terrain.is_some()
            || now < reveal
            || (round != 0 && now >= reveal.checked_add(grace)?)
        {
            return None;
        }
        let seed = Blake2s256::digest(
            (b"MAW/map/43", world, round, self.digest, first.2, last.2).encode(),
        )
        .into();
        let terrain = self.extra.derive(seed);
        Some((seed, terrain, last.1))
    }
}

impl Geography {
    // One permanent genesis record and at most four unarchived rounds.
    pub(crate) fn sample_at(&self, round: u32) -> Option<&Record> {
        Some(&self.samples.iter().find(|r| r.0 == round)?.1)
    }
    pub(crate) fn sample_mut(&mut self, round: u32) -> Option<&mut Record> {
        Some(&mut self.samples.iter_mut().find(|r| r.0 == round)?.1)
    }
    pub(crate) fn movement_event(&mut self, event: Event) {
        if self.round != 0 && self.deadline != 0 {
            self.sample_mut(self.round).unwrap().add(event);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audit_metadata_is_not_an_extra_draw() {
        let run = |h: u32, world: u8, round: u32, msg: u8| {
            let mut r = Record::default();
            r.extra.terms = (h, h + 3, 1);
            r.add((MessageId::new([msg; 32]), h, h.into(), 1, 2, h.into()));
            r.first = Some((h, h - 2, [7; 32]));
            r.last = Some((h + 2, h - 1, [8; 32]));
            let (s, l, _) = r.finish([world; 32], round, h + 3, 8).unwrap();
            (s, l)
        };
        let base = run(8, 1, 1, 2);
        assert_eq!(base, run(9, 1, 1, 2));
        for changed in [run(8, 2, 1, 2), run(8, 1, 2, 2), run(8, 1, 1, 3)] {
            assert_ne!(base.0, changed.0);
            assert_ne!(base.1, changed.1);
        }
    }

    #[test]
    fn no_fallback_no_redraw_and_empty_activity_is_valid() {
        let mut r = Record::default();
        r.extra.terms = (8, 11, 1);
        let finish = |r: &mut Record| r.finish([1; 32], 1, 11, 8);
        assert!(finish(&mut r).is_none());
        r.first = Some((8, 0, [7; 32]));
        for h in [7, 8, 8, 10, 11] {
            r.add((MessageId::new([h; 32]), h.into(), 1, 2, 3, 10));
        }
        assert_eq!(r.activity.len(), 2);
        for last in [(9, 0, [8; 32]), (10, 0, [0; 32]), (11, 0, [8; 32])] {
            r.last = Some(last);
            assert!(finish(&mut r).is_none());
        }
        r.last = Some((10, 0, [8; 32]));
        for block in [10, 19, 20] {
            assert!(r.finish([1; 32], 1, block, 8).is_none());
        }
        let seed = finish(&mut r).unwrap();
        assert!(finish(&mut r).is_none());
        let mut empty = Record {
            first: r.first,
            last: r.last,
            ..Default::default()
        };
        empty.extra.terms = r.extra.terms;
        let (s, l, _) = empty.finish([1; 32], 1, 18, 8).unwrap();
        assert_ne!(seed.0, s);
        assert_eq!(
            s,
            sails_rs::hex::decode(
                "3f0c8ad52c8ae28fd1a5022f5e67e17c86196a539920074fd83416ebbc01273f"
            )
            .unwrap()
            .as_slice()
        );
        assert_eq!(
            l,
            sails_rs::hex::decode(
                "bac9905d3e0e074078ec8950920971415a9101e3539e2ecdd53456535bc4cf0f"
            )
            .unwrap()
            .as_slice()
        );
    }
}
