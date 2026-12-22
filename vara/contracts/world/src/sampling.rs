// Only successful stand-alone journeys and Land-routed journeys are inputs.
// The registration path, including travel-and-register, cannot influence activity.
use crate::*;
pub type Hash = [u8; 32];
pub type Sample = (u32, u32, Hash); // execution block, runtime source, output
pub type Event = (MessageId, u32, u64, u64, u64, u128); // source, height, token, revision, end, fare

#[derive(Default)]
pub struct Record {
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
    pub fn finish(&mut self, round: u32, end: u32, last: Sample) -> Option<Hash> {
        let first = self.first?;
        if first.0 != end
            || last.0 != end + 2
            || self.last.is_some()
            || first.2 == [0; 32]
            || last.2 == [0; 32]
        {
            return None;
        }
        self.last = Some(last);
        Some(
            Blake2s256::digest((b"MAW/map/4", round, end, self.digest, first, last).encode())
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
        let last = (10, 0, [8; 32]);
        assert_eq!(r.finish(1, 8, last), None);
        r.add(e);
        r.add(e);
        let first = Some((8, 0, [7; 32]));
        r.first = first;
        r.add((MessageId::new([1; 32]), 7, 1, 3, 2, 10));
        assert_eq!(r.activity.len(), 1);
        assert_eq!(r.finish(1, 8, (11, 0, [8; 32])), None);
        let seed = r.finish(1, 8, last).unwrap();
        assert_eq!(r.finish(1, 8, last), None);
        let mut empty = Record {
            first,
            ..Default::default()
        };
        assert_ne!(seed, empty.finish(1, 8, last).unwrap());
    }
}
