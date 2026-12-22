use crate::obligation::*;
use sails_rs::prelude::collections::BTreeMap;

#[derive(Default)]
pub struct Deliveries {
    pub(crate) rows: BTreeMap<Key, (Ticket, u8)>,
    busy: BTreeMap<u64, Key>,
}

impl Deliveries {
    // The handler first authenticates the actual message source. An expired
    // preparation may already have been committed by the other side.
    pub fn receive(
        &mut self,
        t: Ticket,
        phase: u8,
        route: Route,
        now: u32,
        eligible: bool,
        apply: impl FnOnce(),
    ) -> Option<u8> {
        let (key, _, (_, subject, _, _, until, _), _) = t;
        if !valid(t, route) || !matches!(phase, PREPARE | COMMIT | CANCEL) {
            return None;
        }
        if let Some((stored, state)) = self.rows.get_mut(&key) {
            if *stored != t {
                return None;
            }
            if *state == PREPARE && phase != PREPARE {
                if phase == COMMIT {
                    apply();
                    *state = APPLIED;
                } else {
                    *state = ABORTED;
                }
                assert_eq!(self.busy.remove(&subject), Some(key));
            }
            return Some(*state);
        }
        if phase == COMMIT {
            return None;
        }
        let state =
            if phase == PREPARE && eligible && now < until && !self.busy.contains_key(&subject) {
                self.busy.insert(subject, key);
                PREPARE
            } else {
                // An early cancellation leaves a durable tombstone for late prepares.
                ABORTED
            };
        self.rows.insert(key, (t, state));
        Some(state)
    }
}
