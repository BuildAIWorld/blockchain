use super::*;

// Append-only decisions. The position's epoch and the unique decision number
// are independent: cancelling a decision must not recycle its identifier.
#[derive(Clone, Copy)]
pub(super) struct Change {
    role: u8,
    from: ActorId,
    pub(super) next: ActorId,
    epoch: u32,
    pub(super) resign: bool,
    ready: u32,
    pub(super) until: u32,
    pub(super) result: u8,
    at: u32,
}

impl Polity {
    pub(super) fn office(&self, role: u8) -> Option<(ActorId, u32)> {
        match role {
            TECH => Some((self.tech, self.epoch)),
            WORLD if self.stage == 1 => Some((self.leader, self.leader_epoch)),
            _ => None,
        }
    }
    fn eligible(&self, next: ActorId) -> bool {
        next != ActorId::zero()
            && !self.committee.contains(&next)
            && ![
                self.founder,
                self.leader,
                self.tech,
                self.bond,
                self.candidate.2,
            ]
            .contains(&next)
    }
    pub(super) fn status(&self, change: &Change, now: u32) -> u8 {
        if change.result != 0 {
            return change.result;
        }
        if now >= change.until
            || self.office(change.role) != Some((change.from, change.epoch))
            || !self.eligible(change.next)
        {
            return 3;
        }
        0
    }
    pub(super) fn pending(&self, role: u8, now: u32) -> Option<u64> {
        self.office(role)?;
        let id = self.pending[usize::from(role - 1)]?;
        (self.status(self.changes.get(&id)?, now) == 0).then_some(id)
    }
    pub(super) fn schedule(
        &mut self,
        who: ActorId,
        role: u8,
        next: ActorId,
        epoch: u32,
        resign: bool,
        now: u32,
    ) -> Option<u64> {
        if self.office(role) != Some((who, epoch))
            || !self.eligible(next)
            || self.pending(role, now).is_some()
        {
            return None;
        }
        let id = (self.changes.len() as u64).checked_add(1)?;
        let change = Change {
            role,
            from: who,
            next,
            epoch,
            resign,
            ready: now.checked_add(NOTICE)?,
            until: now.checked_add(WINDOW)?,
            result: 0,
            at: 0,
        };
        self.changes.insert(id, change);
        self.pending[usize::from(role - 1)] = Some(id);
        Some(id)
    }
    pub(super) fn finish(
        &mut self,
        who: ActorId,
        role: u8,
        id: u64,
        cancel: bool,
        now: u32,
    ) -> bool {
        if self.pending(role, now) != Some(id) {
            return false;
        }
        let mut item = self.changes[&id];
        if cancel {
            if who != item.from {
                return false;
            }
            item.result = 2;
        } else {
            if now < item.ready || now < self.delivery {
                return false;
            }
            let Some(epoch) = item.epoch.checked_add(1) else {
                return false;
            };
            if role == TECH {
                self.tech = item.next;
                self.epoch = epoch;
            } else {
                self.leader = item.next;
                self.leader_epoch = epoch;
            }
            item.result = 1;
            // A concurrent nomination for this address must never revive
            // even if the successful appointee moves away again.
            let other = usize::from(2 - role);
            if let Some(other_id) = self.pending[other] {
                let rival = self.changes.get_mut(&other_id).unwrap();
                if rival.next == item.next && now < rival.until {
                    rival.result = 3;
                    rival.at = now;
                    self.pending[other] = None;
                }
            }
        }
        item.at = now;
        self.changes.insert(id, item);
        self.pending[usize::from(role - 1)] = None;
        true
    }
}

pub struct Offices<'a>(pub(crate) &'a WorldRegistry);
#[service]
impl Offices<'_> {
    #[export]
    pub fn schedule(&mut self, role: u8, next: ActorId, epoch: u32, resign: bool) -> Option<u64> {
        let now = clean();
        if self.0.members.contains(&next) || next == self.0.project || next == exec::program_id() {
            return None;
        }
        self.0
            .polity
            .borrow_mut()
            .as_mut()?
            .schedule(msg::source(), role, next, epoch, resign, now)
    }
    #[export]
    pub fn finish(&mut self, role: u8, id: u64, cancel: bool) -> bool {
        let now = clean();
        self.0
            .polity
            .borrow_mut()
            .as_mut()
            .is_some_and(|g| g.finish(msg::source(), role, id, cancel, now))
    }
    #[export]
    pub fn current(&self, role: u8) -> Option<(ActorId, u32, Option<u64>, u64)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let (who, epoch) = g.office(role)?;
        Some((
            who,
            epoch,
            g.pending(role, exec::block_height()),
            g.changes.len() as u64,
        ))
    }
    #[export]
    pub fn change(&self, id: u64) -> Option<(u8, ActorId, ActorId, u32, bool, u32, u32, u8, u32)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let c = g.changes.get(&id)?;
        Some((
            c.role,
            c.from,
            c.next,
            c.epoch,
            c.resign,
            c.ready,
            c.until,
            g.status(c, exec::block_height()),
            c.at,
        ))
    }
}
