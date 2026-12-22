use super::*;

pub struct Governance<'a>(pub(crate) &'a WorldRegistry);
#[service]
impl Governance<'_> {
    #[export]
    pub fn mandate(
        &self,
    ) -> Option<(
        ActorId,
        [ActorId; 2],
        ActorId,
        ActorId,
        u32,
        u8,
        u32,
        [u8; 32],
        u32,
    )> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        Some((
            g.founder,
            g.committee,
            g.bond,
            g.tech,
            g.epoch,
            g.stage,
            g.delivery,
            g.manifest,
            exec::block_height() / TERM,
        ))
    }
    #[export]
    pub fn transfer_review(&mut self, next: ActorId, epoch: u32) -> bool {
        let now = clean();
        if self.0.members.contains(&next) || next == self.0.project || next == exec::program_id() {
            return false;
        }
        self.0.polity.borrow_mut().as_mut().is_some_and(|g| {
            g.schedule(msg::source(), TECH, next, epoch, false, now)
                .is_some()
        })
    }
    #[export]
    pub async fn enroll_voter(&mut self, token: u64, version: u64) -> bool {
        clean();
        let Some(bond) = self.0.polity.borrow().as_ref().map(|g| g.bond) else {
            return false;
        };
        let who = msg::source();
        let Some((_, end)) = lookup::<(u32, u32)>(bond, POSITION, who).await else {
            return false;
        };
        if lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, token).await
            != Some((who, version))
        {
            return false;
        }
        let now = exec::block_height();
        if now >= end {
            return false;
        }
        let mut state = self.0.polity.borrow_mut();
        let g = state.as_mut().unwrap();
        if let Some(&(wallet, v, _, expiry)) = g.enrollment.get(&token) {
            if v > version || ((wallet, v) == (who, version) && expiry >= end) {
                return false;
            }
        }
        g.enrollment.insert(token, (who, version, now, end));
        true
    }
    #[export]
    pub fn voter(&self, token: u64) -> Option<(ActorId, u64, u32, u32)> {
        self.0
            .polity
            .borrow()
            .as_ref()?
            .enrollment
            .get(&token)
            .copied()
    }
    #[export]
    pub async fn vote(
        &mut self,
        stage: u8,
        round: u32,
        digest: [u8; 32],
        token: u64,
        version: u64,
    ) -> bool {
        clean();
        let who = msg::source();
        if self.0.polity.borrow().is_none() || self.0.proofs.borrow().since == 0 {
            return false;
        }
        if lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, token).await
            != Some((who, version))
        {
            return false;
        }
        self.0.polity.borrow_mut().as_mut().is_some_and(|g| {
            g.cast(
                stage,
                round,
                digest,
                token,
                who,
                version,
                exec::block_height(),
            )
        })
    }
    #[export]
    pub fn ballots(&self, stage: u8, round: u32) -> Vec<(u64, ActorId, u64, u32)> {
        self.0
            .polity
            .borrow()
            .as_ref()
            .and_then(|g| g.ballots.get(&(stage, round)))
            .map(|b| b.votes.clone())
            .unwrap_or_default()
    }
    #[export]
    pub async fn propose(
        &mut self,
        action: u8,
        manifest: [u8; 32],
        resident: u64,
    ) -> Option<[u8; 32]> {
        clean();
        if self.0.proofs.borrow().since == 0 {
            return None;
        }
        let who = msg::source();
        let voter = if resident == 0 {
            None
        } else {
            lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, resident).await
        };
        let now = exec::block_height();
        let mut state = self.0.polity.borrow_mut();
        let g = state.as_mut()?;
        if !(who == g.tech
            || (g.stage == 1 && who == g.leader)
            || (g.stage == 2 && g.committee.contains(&who))
            || (g.stage == 3
                && g.enrollment.get(&resident).is_some_and(|v| {
                    v.0 == who
                        && voter == Some((who, v.1))
                        && now >= v.2.saturating_add(NOTICE)
                        && v.3 > now
                })))
        {
            return None;
        }
        let revoked = self.0.proposals.borrow().first().is_some_and(|p| p.7);
        g.open(
            (self.0.network, self.0.members[0], exec::program_id()),
            action,
            manifest,
            now,
            revoked,
        )
    }
    #[export]
    pub fn motion(
        &self,
        digest: [u8; 32],
    ) -> Option<(
        u8,
        [u8; 32],
        u32,
        u8,
        u32,
        u32,
        Option<ActorId>,
        Vec<ActorId>,
        Vec<(u64, ActorId, u64, u32)>,
        u32,
    )> {
        let state = self.0.polity.borrow();
        let m = state.as_ref()?.motions.get(&digest)?;
        Some((
            m.action,
            m.manifest,
            m.tech_epoch,
            m.stage,
            m.until,
            m.ready,
            m.technical,
            m.world.clone(),
            m.residents.votes.clone(),
            m.done,
        ))
    }
    #[export]
    pub fn approve(&mut self, digest: [u8; 32], mask: u8) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some(mut m) = g.motions.get(&digest).cloned() else {
            return false;
        };
        if !m.sign(g, msg::source(), mask, now) {
            return false;
        }
        g.motions.insert(digest, m);
        true
    }
    #[export]
    pub fn latest(&self) -> Option<(u64, [u8; 32])> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        Some(
            g.archive
                .last_key_value()
                .map_or((0, [0; 32]), |(&seq, (id, _))| (seq, *id)),
        )
    }
    #[export]
    pub fn execute(&mut self, digest: [u8; 32]) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some(m) = g.motions.get(&digest) else {
            return false;
        };
        if !m.live(g, now) || !m.quorum() || m.ready == 0 || now < m.ready {
            return false;
        }
        let mut list = self.0.proposals.borrow_mut();
        match m.action {
            GRANT => {
                if now < g.delivery
                    || list.first().is_some_and(|p| p.7)
                    || (g.manifest != [0; 32] && g.manifest != m.manifest)
                {
                    return false;
                }
                if list.is_empty() {
                    list.push(g.candidate);
                }
                g.manifest = m.manifest;
                g.delivery = now.saturating_add(DELIVERY).min(m.until);
            }
            REVOKE => {
                let Some(p) = list.first_mut() else {
                    return false;
                };
                if p.7 || g.manifest != m.manifest {
                    return false;
                }
                p.7 = true;
                g.delivery = 0;
            }
            REPLACE => {
                if g.stage != 3
                    || !list.first().is_some_and(|p| p.6 && p.7)
                    || g.sealed.is_some()
                    || g.transition.is_some()
                {
                    return false;
                }
                let Some(end) = now.checked_add(40) else {
                    return false;
                };
                let next = successor(g.candidate, digest);
                g.transition = Some((digest, next, now + NOTICE, end));
            }
            _ => return false,
        }
        let action = m.action;
        g.motions.get_mut(&digest).unwrap().done = now;
        let p = list[0];
        drop(list);
        drop(state);
        if action == REPLACE {
            self.relay_plan();
        } else if p.6 || p.7 {
            Admission(self.0).send(1, p);
        }
        true
    }
    #[export]
    pub fn transition(&self) -> Option<([u8; 32], ActorId, u32, u32)> {
        self.0.polity.borrow().as_ref()?.transition
    }
    #[export]
    pub fn relay_plan(&mut self) -> bool {
        clean();
        let state = self.0.polity.borrow();
        let Some(g) = state.as_ref() else {
            return false;
        };
        let Some(plan) = g.transition else {
            return false;
        };
        g.sealed.is_none() && dispatch(g.candidate.2, PLAN, plan)
    }
    #[export]
    pub fn record_abort(&mut self, digest: [u8; 32]) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        if msg::source() != g.candidate.2
            || g.sealed.is_some()
            || !g.transition.is_some_and(|t| t.0 == digest && now >= t.3)
        {
            return false;
        }
        g.transition = None;
        true
    }
    #[export]
    pub fn record_seal(
        &mut self,
        digest: [u8; 32],
        target: ActorId,
        checkpoint: [u8; 32],
        at: u32,
    ) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some((id, next, stop, end)) = g.transition else {
            return false;
        };
        let record = (digest, target, checkpoint, at);
        if msg::source() != g.candidate.2
            || (digest, target) != (id, next)
            || !(stop..end).contains(&at)
            || at > now
            || checkpoint == [0; 32]
            || g.sealed.is_some_and(|s| s != record)
        {
            return false;
        }
        g.sealed = Some(record);
        dispatch(next, ACTIVATE, (id, g.candidate.2, checkpoint, at))
    }
    #[export]
    pub fn writer(&self) -> Option<(ActorId, u32, Option<([u8; 32], ActorId, [u8; 32], u32)>)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        if g.manifest == [0; 32] {
            return None;
        }
        Some((
            g.sealed.map_or(g.candidate.2, |s| s.1),
            if g.sealed.is_some() { 2 } else { 1 },
            g.sealed,
        ))
    }
}
fn successor(p: Proposal, digest: Hash) -> ActorId {
    address(
        p.0,
        Hasher::digest((b"MAW/Production/v1", p.2, digest).encode()).into(),
    )
}
