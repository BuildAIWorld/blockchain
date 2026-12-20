use super::*;
use transfers::{ACCEPT, CANCEL, DECLINE, OFFER};

// Stable wire codes. A reserved kind does not convey authority or create an asset.
pub const RESIDENT: u8 = 1;
pub const PLOT: u8 = 2;
pub const RESOURCE: u8 = 3;
pub const SCHEMA: u16 = 6;
pub const GRID_VERSION: u16 = 1;
pub const TERRAIN_VERSION: u16 = 1;
pub const MODEL_VERSION: u16 = 1;
pub const PLOT_METRES: u16 = 16;

impl residents::Residents {
    pub fn version(&self, token: TokenId) -> u64 {
        self.versions.get(&token).copied().unwrap_or(0)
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
        if kind != RESIDENT
            || id == 0
            || caller == ActorId::zero()
            || expected.0 == 0
            || expected != (p.version(id), RULE_VERSION)
        {
            return false;
        }
        match action {
            1..=4 => p.playable(caller, id, now),
            OFFER => p.playable(caller, id, now) && !self.pending.contains_key(&id),
            ACCEPT | CANCEL | DECLINE => {
                p.handovers
                    .active(id, now)
                    .is_some_and(|(_, from, to, _, _)| {
                        p.token(from) == id
                            && match action {
                                ACCEPT => caller == to && p.token(to) == 0,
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
            _ => false,
        }
    }
}
