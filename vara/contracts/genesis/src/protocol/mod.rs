use super::*;
pub(crate) mod lifecycle;
mod protocol_actions;
pub(crate) mod rules;
#[cfg(test)]
mod safety_tests;

use transfers::{ACCEPT, CANCEL, DECLINE, OFFER};

// Stable wire codes. A reserved kind does not convey authority or create an asset.
pub const RESIDENT: u8 = 1;
pub const PLOT: u8 = 2;
pub const RESOURCE: u8 = 3;
pub const SCHEMA: u16 = if DEPLOYMENT >= 23 { 17 } else { 16 };
pub const GRID_VERSION: u16 = 1;
pub const TERRAIN_VERSION: u16 = 3;
pub const MODEL_VERSION: u16 = 2;
pub const PLOT_METRES: u16 = 16;

impl residents::Residents {
    pub fn version(&self, token: TokenId) -> u64 {
        self.control
            .get(token)
            .map_or(0, |c| c.changes.len() as u64 + 1)
    }
}

impl Matrix {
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
            || kind != RESIDENT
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
            1..=4 | mobility::MOVE => p.playable(caller, id, now),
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

    pub fn exists(&self, kind: u8, id: u64) -> bool {
        match kind {
            RESIDENT => self.people.records.contains_key(&id),
            PLOT => self.plots.contains_key(&id),
            RESOURCE => matches!(id, 0 | 1), // existing wood and ore wire IDs
            7 => self
                .assets
                .jobs
                .get(&id)
                .is_some_and(|j| j.outcome == assets::COMPLETE),
            _ => false,
        }
    }
}
