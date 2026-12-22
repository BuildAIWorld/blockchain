use crate::obligation::*;
use sails_rs::prelude::{collections::BTreeMap, *};

#[derive(Default)]
pub struct Journal {
    pub(crate) rows: BTreeMap<Key, (Ticket, u8, bool)>,
    busy: BTreeMap<u64, Key>,
}
impl Journal {
    pub fn pending(&self, subject: u64) -> bool {
        self.busy.contains_key(&subject)
    }

    pub fn reserve(&mut self, t: Ticket, route: Route, now: u32) -> bool {
        let (key, _, (_, subject, _, _, until, _), _) = t;
        if !valid(t, route) || now >= until || self.rows.contains_key(&key) || self.pending(subject)
        {
            return false;
        }
        self.busy.insert(subject, key);
        self.rows.insert(key, (t, PREPARE, false));
        true
    }

    // A delayed PREPARE must never reverse either decision.
    pub fn acknowledge(&mut self, t: Ticket, phase: u8, now: u32, allowed: bool) -> bool {
        let Some((stored, state, _)) = self.rows.get_mut(&t.0) else {
            return false;
        };
        if *stored != t {
            return false;
        }
        let (_, _, _, _, until, _) = t.2;
        match (*state, phase) {
            (PREPARE, PREPARE) => {
                *state = if allowed && now < until {
                    COMMIT
                } else {
                    CANCEL
                }
            }
            (PREPARE, ABORTED) | (CANCEL, ABORTED) | (COMMIT, APPLIED) => *state = phase,
            (a, b) if a == b && matches!(a, APPLIED | ABORTED) => (),
            _ => return false,
        }
        true
    }

    pub fn expire(&mut self, key: Key, now: u32) -> bool {
        let Some((t, state, _)) = self.rows.get_mut(&key) else {
            return false;
        };
        let (_, _, _, _, until, _) = t.2;
        if now < until || *state != PREPARE {
            return false;
        }
        *state = CANCEL;
        true
    }

    // Only a successful enqueue may close the financial obligation.
    pub fn pay(
        &mut self,
        key: Key,
        project: ActorId,
        enqueue: impl FnOnce(ActorId, u128) -> bool,
    ) -> bool {
        let Some((t, state, sent)) = self.rows.get_mut(&key) else {
            return false;
        };
        let (_, subject, _, _, _, value) = t.2;
        let recipient = match *state {
            APPLIED => project,
            ABORTED => key.0,
            _ => return false,
        };
        if *sent || (value > 0 && !enqueue(recipient, value)) {
            return false;
        }
        *sent = true;
        assert_eq!(self.busy.remove(&subject), Some(key));
        true
    }
}
