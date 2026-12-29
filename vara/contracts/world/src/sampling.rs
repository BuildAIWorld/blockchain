// The journey digest excludes survey registration, including travel-and-register.
// Successful non-travel actions enter the terrain seed separately, via Activity.
use crate::*;
pub type Hash = [u8; 32];
pub type Sample = (u32, u32, Hash); // execution block, runtime source, output
pub type Event = (MessageId, u32, u64, u64, u64, u128); // source, height, token, revision, end, fare

pub const GENESIS: u64 = 1_692_803_367_000;
pub fn target(ms: u64) -> Option<u32> {
    let elapsed = ms.checked_sub(GENESIS)?;
    (elapsed.div_ceil(3000) + 3).try_into().ok()
}

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Record {
    pub(crate) extra: activity::Activity,
    pub sealed_ms: u64,
    pub signature: Option<[[u8; 16]; 3]>,
    pub activity: Vec<Event>,
    pub digest: Hash,
    pub first: Option<Sample>,
    pub last: Option<Sample>,
}
impl Record {
    pub fn add(&mut self, event: Event) {
        if self.first.is_some() || self.activity.iter().any(|e| e.0 == event.0) {
            return;
        }
        self.digest = Blake2s256::digest((self.digest, event.0).encode()).into();
        self.activity.push(event);
    }
    pub fn finish(
        &mut self,
        world: Hash,
        round: u32,
        end: u32,
        pulse: u32,
        signature: [[u8; 16]; 3],
        now: u32,
        window: u32,
        ms: u64,
    ) -> Option<(Hash, Hash, u32)> {
        let first = self.first?;
        let last = self.last?;
        if first.0 != end
            || last.0 != end + 2
            || first.2 == [0; 32]
            || last.2 == [0; 32]
            || self.signature.is_some()
            || target(self.sealed_ms)? != pulse
            || now < last.0
            || (round != 0 && now >= end.checked_add(window)?)
            || ms < GENESIS + (u64::from(pulse) - 1) * 3000
        {
            return None;
        }
        self.signature = Some(signature);
        let seed = Blake2s256::digest(
            (
                b"MAW/map/37",
                world,
                round,
                self.digest,
                first.2,
                last.2,
                signature,
            )
                .encode(),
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
        if self.round != 0 && event.1 < self.deadline {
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
            r.add((MessageId::new([msg; 32]), h - 1, h.into(), 1, 2, h.into()));
            r.sealed_ms = GENESIS + u64::from(h);
            r.first = Some((h, h - 2, [7; 32]));
            r.last = Some((h + 2, h - 1, [8; 32]));
            let (s, l, _) = r
                .finish(
                    [world; 32],
                    round,
                    h,
                    4,
                    [[9; 16]; 3],
                    h + 2,
                    8,
                    GENESIS + 9000,
                )
                .unwrap();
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
        let e = (MessageId::zero(), 3, 1, 2, 3, 10);
        let proof =
            |r: &mut Record| r.finish([1; 32], 1, 8, 3, [[9; 16]; 3], 11, 8, GENESIS + 9000);
        assert_eq!(target(GENESIS + 1), Some(4));
        assert_eq!(target(GENESIS + 3000), Some(4));
        assert_eq!(proof(&mut r), None);
        r.add(e);
        r.add(e);
        r.first = Some((8, 0, [7; 32]));
        r.sealed_ms = GENESIS;
        r.add((MessageId::new([1; 32]), 7, 1, 3, 2, 10));
        assert_eq!(r.activity.len(), 1);
        r.last = Some((11, 0, [8; 32]));
        assert_eq!(proof(&mut r), None);
        r.last = Some((10, 0, [8; 32]));
        for (pulse, block, ms) in [
            (2, 11, 9000),
            (4, 11, 9000),
            (3, 11, 5999),
            (3, 9, 9000),
            (3, 16, 24000),
        ] {
            assert_eq!(
                r.finish([1; 32], 1, 8, pulse, [[9; 16]; 3], block, 8, GENESIS + ms),
                None
            );
        }
        let seed = proof(&mut r).unwrap();
        assert_eq!(proof(&mut r), None);
        let mut empty = Record {
            first: r.first,
            last: r.last,
            sealed_ms: r.sealed_ms,
            ..Default::default()
        };
        assert_ne!(seed, proof(&mut empty).unwrap());
    }
}
