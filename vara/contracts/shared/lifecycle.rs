use crate::*;

// World ledger and signing endpoint. Permissions and timing bounds are fixed at genesis.
pub type Hash = [u8; 32];
pub type Pause = (u32, u32, String);
pub type Notice = (ActorId, Hash, Hash, u32, u32, u32);
pub type Archive = (u32, Hash);
pub const NOTICE: u32 = 12;
pub const DRAIN: u32 = 1200;
pub const MAX_PAUSE: u32 = 120;
pub const COOLDOWN: u32 = 120;

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Lifecycle {
    pub emergency: ActorId,
    pub governance: ActorId,
    pub notice_blocks: u32,
    pub drain_blocks: u32,
    pub max_pause: u32,
    pub cooldown_blocks: u32,
    pub pauses: BTreeMap<u8, Pause>,
    pub notice: Option<Notice>,
    pub(crate) proposals: Decisions,
    pub archive: Option<Archive>,
}
impl Default for Lifecycle {
    fn default() -> Self {
        Self::with_timing((NOTICE, DRAIN, MAX_PAUSE, COOLDOWN))
    }
}
impl Lifecycle {
    pub fn with_timing(
        (notice_blocks, drain_blocks, max_pause, cooldown_blocks): (u32, u32, u32, u32),
    ) -> Self {
        Self {
            emergency: ActorId::zero(),
            governance: ActorId::zero(),
            notice_blocks,
            drain_blocks,
            max_pause,
            cooldown_blocks,
            pauses: Default::default(),
            notice: None,
            proposals: Default::default(),
            archive: None,
        }
    }
    pub fn configure(&mut self, governance: ActorId, timing: (u32, u32, u32, u32)) {
        self.governance = governance;
        self.notice_blocks = timing.0;
        self.drain_blocks = timing.1;
        self.max_pause = timing.2;
        self.cooldown_blocks = timing.3;
    }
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
            || !(1..=self.max_pause).contains(&blocks)
            || reason.len() > 128
            || !reason.chars().any(char::is_alphanumeric)
            || reason.chars().any(char::is_control)
            || self
                .pauses
                .get(&module)
                .is_some_and(|p| now < p.1.saturating_add(self.cooldown_blocks))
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
        let Some(stop) = now.checked_add(self.notice_blocks) else {
            return false;
        };
        let Some(end) = stop.checked_add(self.drain_blocks) else {
            return false;
        };
        self.proposals.insert(proposal, ());
        self.notice = Some((next, code, proposal, now, stop, end));
        true
    }
}

// One full 32-byte proposal ID per decision. Reuse the existing exact
// request index in all three ledgers without a second hash tree.
#[derive(Default, Encode)]
#[codec(crate=scale_codec)]
pub(crate) struct Decisions(Store<(ActorId, u128), ()>);
impl Decisions {
    pub fn contains_key(&self, key: &Hash) -> bool {
        self.0.contains_key(&(ActorId::new(*key), 0))
    }
    pub fn insert(&mut self, key: Hash, (): ()) {
        self.0.insert((ActorId::new(key), 0), ());
    }
}
