// Isolated lower-bound measurement. The original authorization stays outstanding
// until Recovery closes it. A benchmark profile can hold one subject per target.
// No production grant or authorization service imports this state.
use crate::*;

#[derive(Default)]
pub struct SampleLock {
    anchor: Option<(Key, obligation::Terms)>,
    uses: u8,
    pending: Option<Key>,
}
impl SampleLock {
    pub fn retain(&mut self, key: Key, terms: obligation::Terms) {
        if self.anchor.is_none() && matches!(terms.0, 23 | 3) {
            self.anchor = Some((key, terms));
            self.uses = 0;
        }
    }
    pub fn consume(
        &mut self,
        wallet: ActorId,
        action: u8,
        token: u64,
        epoch: u64,
        rule: u32,
        now: u32,
    ) -> bool {
        let Some(((who, _), (scope, id, v, r, end, _))) = self.anchor else {
            return false;
        };
        if (wallet, token, epoch, rule) != (who, id, v, r)
            || now >= end
            || self.uses >= 32
            || !matches!((scope, action), (23, 23 | 24) | (3, 3 | 4))
        {
            return false;
        }
        self.uses += 1;
        true
    }
    pub fn wait(&mut self, key: Key) {
        assert!(self.pending.replace(key).is_none());
    }
    pub fn retained(&mut self, key: Key) -> bool {
        if self.pending == Some(key) {
            self.pending = None;
            return true;
        }
        self.anchor.is_some_and(|a| a.0 == key)
    }
    pub fn detach(&mut self, key: Key) -> bool {
        if self.anchor.is_some_and(|a| a.0 == key) {
            if self.pending.is_some() {
                return false;
            }
            self.anchor = None;
        }
        true
    }
}

#[test]
fn sampling_cannot_survive_close_or_release_during_a_round() {
    let mut sample = SampleLock::default();
    let who = ActorId::new([5; 32]);
    let key = (who, 1);
    sample.retain(key, (23, 1, 1, 1, 80, 1));
    assert!(!sample.consume(who, 23, 1, 2, 1, 50));
    assert!(!sample.consume(who, 23, 1, 1, 1, 80));
    assert!(!sample.consume(who, 3, 1, 1, 1, 50));
    for _ in 0..32 {
        assert!(sample.consume(who, 24, 1, 1, 1, 50))
    }
    assert!(!sample.consume(who, 24, 1, 1, 1, 50));
    sample.wait((who, 2));
    assert!(!sample.detach(key));
    assert!(sample.retained((who, 2)));
    assert!(sample.detach(key));
    assert!(!sample.consume(who, 23, 1, 1, 1, 50));
}
