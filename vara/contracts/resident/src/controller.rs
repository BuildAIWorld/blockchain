use crate::*;
use transfers::{ACCEPT, CANCEL, DECLINE, OFFER};
impl State {
    // Version and action are checked on every write, including a return to the original wallet.
    // Recipient actions derive their authority exclusively from a still-live, matching offer.
    pub fn authorized(
        &self,
        caller: ActorId,
        subject: (u8, u64),
        expected: (u64, u32),
        action: u8,
        now: u32,
    ) -> bool {
        let (kind, id) = subject;
        let p = &self.people;
        if !self.lifecycle.permits(action, now)
            || kind != 1
            || id == 0
            || caller == ActorId::zero()
            || expected.0 == 0
            || expected.0 != p.version(id)
            || (expected.1 != self.rules.at(now).id
                && !(matches!(action, ACCEPT | CANCEL | DECLINE)
                    && p.handovers
                        .deposit(id)
                        .and_then(|key| self.receipts.get(&key))
                        .is_some_and(|receipt| receipt.6 == expected.1)))
        {
            return false;
        }
        match action {
            1..=4 | 23 => p.playable(caller, id, now),
            OFFER => self.conflicts(id) == 0 && p.playable(caller, id, now),
            ACCEPT | CANCEL | DECLINE => {
                p.handovers
                    .active(id, now)
                    .is_some_and(|(_, from, to, _, _)| {
                        p.token(from) == id
                            && match action {
                                ACCEPT => {
                                    caller == to
                                        && self.conflicts(id) == 0
                                        && p.token(to) == 0
                                        && now >= p.handovers.ready[&id]
                                }
                                CANCEL => caller == from,
                                DECLINE => caller == to,
                                _ => false,
                            }
                    })
            }
            _ => false,
        }
    }
}
