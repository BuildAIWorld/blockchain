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
            mobility::MOVE => 6,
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
            || !(1..=5).contains(&module) && !(DEPLOYMENT >= 23 && module == 6)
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

// Stream SCALE bytes in canonical map order. The rehearsal is for small DEV worlds only.
struct DigestWriter(Blake2s256);
impl Output for DigestWriter {
    fn write(&mut self, bytes: &[u8]) {
        self.0.update(bytes);
    }
}

impl Matrix {
    pub fn checkpoint(&self, world: (Hash, ActorId)) -> Option<Hash> {
        if !self.funds.balanced()
            || self.funds.pending != 0
            || self.funds.due != 0
            || !self.assets.busy.is_empty()
            || self.assets.escrow != [0; 2]
            || self.deadline != 0
            || !self.pending.is_empty()
            || !self.registrations.is_empty()
            || !self.people.handovers.drained()
            || self.receipts.values().any(|r| r.1 == 1)
            || !self.security.changes.is_empty()
            || !self.valid_identity()
            || (DEPLOYMENT >= 23 && !self.valid_journeys())
            || self.grid.revealed != self.plots.len() as u64
            || self.grid.revealed > CAP
        {
            return None;
        }
        let mut ground = [0u64; 2];
        let mut inventory = [0u64; 2];
        let mut sales = 0;
        let mut prepared = 0;
        let mut installed = [0u64; 2];
        for (&id, p) in &self.plots {
            if coords(id).is_none()
                || [p.owner, p.discoverer]
                    .iter()
                    .any(|&t| t != 0 && !self.people.records.contains_key(&t))
                || p.owner != 0 && (!p.sale || p.rights.revision == 0)
                || p.rights.user != 0 && !self.people.records.contains_key(&p.rights.user)
                || p.prepared && p.owner == 0
            {
                return None;
            }
            if p.rights.order != 0 {
                return None;
            }
            if p.rights.fixture != 0 {
                let job = self.assets.jobs.get(&p.rights.fixture)?;
                if job.demolished || job.plot != id || job.outcome != assets::COMPLETE {
                    return None;
                }
                for i in 0..2 {
                    installed[i] = installed[i].checked_add(job.input[i])?;
                }
            }
            sales += (p.owner != 0) as u64;
            prepared += p.prepared as u64;
            ground[0] += p.wood as u64;
            ground[1] += p.ore as u64;
        }
        for (token, stock) in &self.inventory {
            if !self.people.records.contains_key(token) {
                return None;
            }
            for i in 0..2 {
                inventory[i] = inventory[i].checked_add(stock[i])?;
            }
        }
        if sales != self.sales || prepared != self.prepared {
            return None;
        }
        if inventory != self.assets.hand || installed != self.assets.installed {
            return None;
        }
        for i in 0..2 {
            if [self.wood, self.ore][i]
                .checked_add(ground[i])?
                .checked_add(self.extracted[i])?
                != [WOOD, ORE][i]
                || inventory[i]
                    .checked_add(installed[i])?
                    .checked_add(self.assets.spent[i])?
                    != self.extracted[i]
            {
                return None;
            }
        }
        let mut out = DigestWriter(Blake2s256::new());
        (
            b"world-checkpoint-v15",
            world,
            protocol::SCHEMA,
            self.rules.at(u32::MAX).id,
        )
            .encode_to(&mut out);
        self.encode_to(&mut out);
        Some(out.0.finalize().into())
    }

    pub fn archive(
        &mut self,
        caller: ActorId,
        world: (Hash, ActorId),
        now: u32,
        proposal: Hash,
        digest: Hash,
    ) -> bool {
        if caller == ActorId::zero()
            || self.lifecycle.governance != caller
            || self.lifecycle.phase(now) != 2
            || self.lifecycle.notice.map(|n| n.2) != Some(proposal)
            || self.checkpoint(world) != Some(digest)
        {
            return false;
        }
        self.lifecycle.archive = Some((now, digest));
        true
    }
}
