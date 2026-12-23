use crate::*;

// World ledger and signing endpoint. Permissions are fixed, never assigned by a setter.
pub type Hash = [u8; 32];
pub type Pause = (u32, u32, String);
pub type Notice = (ActorId, Hash, Hash, u32, u32, u32);
pub type Archive = (u32, Hash);
pub const NOTICE: u32 = 12;
pub const DRAIN: u32 = 1200;
pub const MAX_PAUSE: u32 = 120;
pub const COOLDOWN: u32 = 120;

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Lifecycle {
    pub emergency: ActorId,
    pub governance: ActorId,
    pub pauses: BTreeMap<u8, Pause>,
    pub notice: Option<Notice>,
    pub(crate) proposals: BTreeMap<Hash, ()>,
    pub archive: Option<Archive>,
}

impl Lifecycle {
    pub fn phase(&self, now: u32) -> u8 {
        if self.archive.is_some() {
            return 3;
        }
        match self.notice {
            Some((_, _, _, _, stop, end)) if now < stop && now < end => 1,
            Some((_, _, _, _, _, end)) if now < end => 2,
            _ => 0,
        }
    }

    pub fn permits(&self, action: u8, now: u32) -> bool {
        if self.archive.is_some() {
            return false;
        }
        let module = match action {
            1 => 1,
            23 => 6,
            2 => 2,
            3 | 4 => 3,
            6 => 4,
            7 | 8 => 5,
            // Timeout, cancel and decline are exits, including during draining.
            5 | 9 | 10 => return true,
            _ => return false,
        };
        self.phase(now) < 2 && !self.pauses.get(&module).is_some_and(|p| now < p.1)
    }

    pub fn pause(
        &mut self,
        caller: ActorId,
        now: u32,
        module: u8,
        blocks: u32,
        reason: String,
    ) -> bool {
        if caller == ActorId::zero()
            || caller != self.emergency
            || self.phase(now) >= 2
            || !(1..=5).contains(&module) && module != 6
            || !(1..=MAX_PAUSE).contains(&blocks)
            || reason.len() > 128
            || !reason.chars().any(char::is_alphanumeric)
            || reason.chars().any(char::is_control)
            || self
                .pauses
                .get(&module)
                .is_some_and(|p| now < p.1.saturating_add(COOLDOWN))
        {
            return false;
        }
        let Some(end) = now.checked_add(blocks) else {
            return false;
        };
        self.pauses.insert(module, (now, end, reason));
        true
    }

    pub fn announce(
        &mut self,
        caller: ActorId,
        now: u32,
        next: ActorId,
        code: Hash,
        proposal: Hash,
    ) -> bool {
        if caller == ActorId::zero()
            || caller != self.governance
            || self.phase(now) != 0
            || next == ActorId::zero()
            || next == caller
            || next == self.emergency
            || code == [0; 32]
            || proposal == [0; 32]
            || self.proposals.contains_key(&proposal)
        {
            return false;
        }
        let Some(end) = now.checked_add(NOTICE + DRAIN) else {
            return false;
        };
        self.proposals.insert(proposal, ());
        self.notice = Some((next, code, proposal, now, now + NOTICE, end));
        true
    }
}
