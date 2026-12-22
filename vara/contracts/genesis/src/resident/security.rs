use crate::*;
use transfers::TTL;

pub type Guard = (ActorId, u32);
pub type Change = (ActorId, u32, u32, u32); // proposed guard, delay, not-before, expiry
pub const PROPOSE: u8 = 11;
pub const CONFIRM: u8 = 12;
pub const CANCEL_CHANGE: u8 = 13;
pub const VETO: u8 = 14;
pub const CLEANUP: u8 = 15;

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Security {
    pub guards: BTreeMap<TokenId, Guard>,
    pub changes: BTreeMap<TokenId, Change>,
    pub revisions: BTreeMap<TokenId, u64>,
}
impl Security {
    pub fn revision(&self, id: TokenId) -> u64 {
        self.revisions.get(&id).copied().unwrap_or_default()
    }
    pub fn clear(&mut self, id: TokenId) {
        self.guards.remove(&id);
        self.changes.remove(&id);
        self.revisions.remove(&id);
    }
}

impl Matrix {
    // The guardian can stop an offer and return the escrow only to its original payer.
    // It cannot send an offer, select a recipient, or take over a lost account.
    pub fn guard_action(
        &mut self,
        caller: ActorId,
        action: u8,
        id: TokenId,
        expected: (u64, u64),
        target: ActorId,
        delay: u32,
        ticket: u64,
        now: u32,
    ) -> Option<ActorId> {
        let p = &self.people;
        let owner = p.holder(id);
        let sec = &mut self.security;
        if caller == ActorId::zero()
            || owner == ActorId::zero()
            || self.lifecycle.archive.is_some()
            || expected != (p.version(id), sec.revision(id))
        {
            return None;
        }
        let guard = sec.guards.get(&id).copied().unwrap_or_default();
        let change = sec.changes.get(&id).copied();
        if action == VETO {
            if caller != guard.0 || p.handovers.active(id, now)?.3 != ticket {
                return None;
            }
            return Some(self.veto_offer(id));
        }
        let next = expected.1.checked_add(1)?;
        match action {
            PROPOSE
                if caller == owner
                    && self.lifecycle.permits(7, now)
                    && p.handovers.active(id, now).is_none()
                    && change.is_none()
                    && target != owner
                    && (target, delay) != guard =>
            {
                if target == ActorId::zero() {
                    if delay != 0 {
                        return None;
                    }
                } else if !(1..=TTL / 2).contains(&delay) {
                    return None;
                }
                let ready = now.checked_add(guard.1)?;
                sec.changes
                    .insert(id, (target, delay, ready, ready.checked_add(TTL)?));
            }
            CONFIRM if self.lifecycle.permits(7, now) => {
                let (to, blocks, ready, end) = change?;
                if (target, delay) != (to, blocks) || now < ready || now >= end {
                    return None;
                }
                if to == ActorId::zero() {
                    if caller != owner {
                        return None;
                    }
                    sec.guards.remove(&id);
                } else {
                    if caller != to {
                        return None;
                    }
                    sec.guards.insert(id, (to, blocks));
                }
                sec.changes.remove(&id);
            }
            CANCEL_CHANGE if change.is_some() && (caller == owner || caller == guard.0) => {
                sec.changes.remove(&id);
            }
            CLEANUP if change.is_some_and(|c| now >= c.3) => {
                sec.changes.remove(&id);
            }
            _ => return None,
        }
        sec.revisions.insert(id, next);
        Some(ActorId::zero())
    }
}
