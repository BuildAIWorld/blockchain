// Only successful stand-alone journeys and Land-routed journeys are inputs.
// The registration path, including travel-and-register, cannot influence activity.
use crate::*;
pub type Hash = [u8; 32];
pub type Sample = (u32, u32, Hash); // execution block, runtime source, output
pub type Event = (MessageId, u32, u64, u64, u64, u128); // source, height, token, revision, end, fare

pub const GENESIS: u64 = 1_692_803_367_000;
pub fn target(ms: u64) -> Option<u32> {
    let elapsed = ms.checked_sub(GENESIS)?;
    (elapsed.div_ceil(3000) + 3).try_into().ok()
}

#[derive(Default)]
pub struct Record {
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
        self.digest = Blake2s256::digest((self.digest, event).encode()).into();
        self.activity.push(event);
    }
    pub fn finish(
        &mut self,
        round: u32,
        end: u32,
        pulse: u32,
        signature: [[u8; 16]; 3],
        now: u32,
        window: u32,
        ms: u64,
    ) -> Option<Hash> {
        let first = self.first?;
        let last = self.last?;
        if first.0 != end
            || last.0 != end + 2
            || first.2 == [0; 32]
            || last.2 == [0; 32]
            || self.signature.is_some()
            || target(self.sealed_ms)? != pulse
            || now < last.0
            || now >= end.checked_add(window)?
            || ms < GENESIS + (u64::from(pulse) - 1) * 3000
        {
            return None;
        }
        self.signature = Some(signature);
        Some(
            Blake2s256::digest(
                (
                    b"MAW/map/5",
                    round,
                    end,
                    self.digest,
                    first,
                    last,
                    self.sealed_ms,
                    pulse,
                    signature,
                )
                    .encode(),
            )
            .into(),
        )
    }
}

impl Geography {
    pub(crate) fn movement_event(&mut self, event: Event) {
        if event.1 < self.deadline {
            self.samples.entry(self.round).or_default().add(event);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_fallback_no_redraw_and_empty_activity_is_valid() {
        let mut r = Record::default();
        let e = (MessageId::zero(), 3, 1, 2, 3, 10);
        let proof = |r: &mut Record| r.finish(1, 8, 3, [[9; 16]; 3], 11, 8, GENESIS + 9000);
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
                r.finish(1, 8, pulse, [[9; 16]; 3], block, 8, GENESIS + ms),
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
