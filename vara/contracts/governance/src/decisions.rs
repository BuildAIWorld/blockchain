use super::*;

pub struct Governance<'a>(pub(crate) &'a Council);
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
        let g = &*state;
        Some((
            g.founder,
            g.committee,
            g.bond,
            g.tech,
            g.epoch,
            g.stage,
            g.delivery,
            g.manifest,
            exec::block_height() / g.term_blocks(),
        ))
    }
    #[export]
    pub fn transfer_review(&mut self, next: ActorId, epoch: u32) -> bool {
        let now = self.0.clean();
        if self.0.reserved(next) {
            return false;
        }
        self.0
            .polity
            .borrow_mut()
            .schedule(msg::source(), TECH, next, epoch, false, now)
            .is_some()
    }
    #[export]
    pub async fn enroll_voter(&mut self, token: u64, version: u64) -> bool {
        self.0.clean();
        let bond = self.0.polity.borrow().bond;
        if bond == ActorId::zero() {
            return false;
        };
        let who = msg::source();
        let Some((_, end)) = lookup::<(u32, u32)>(bond, POSITION, who).await else {
            return false;
        };
        if lookup::<(ActorId, u64)>(self.0.binding.manifest.peers[RESIDENT], CONTROLLER, token)
            .await
            != Some((who, version))
        {
            return false;
        }
        let now = exec::block_height();
        if now >= end {
            return false;
        }
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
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
        self.0.polity.borrow().enrollment.get(&token).copied()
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
        self.0.clean();
        let who = msg::source();

        if lookup::<(ActorId, u64)>(self.0.binding.manifest.peers[RESIDENT], CONTROLLER, token)
            .await
            != Some((who, version))
        {
            return false;
        }
        self.0.polity.borrow_mut().cast(
            stage,
            round,
            digest,
            token,
            who,
            version,
            exec::block_height(),
        )
    }
    #[export]
    pub fn ballots(&self, stage: u8, round: u32) -> Vec<(u64, ActorId, u64, u32)> {
        self.0
            .polity
            .borrow()
            .ballots
            .get(&(stage, round))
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
        self.0.clean();
        if self.0.binding.manifest.peers[WORKSHOP] == ActorId::zero() {
            return None;
        }
        let who = msg::source();
        let voter = if resident == 0 {
            None
        } else {
            lookup::<(ActorId, u64)>(
                self.0.binding.manifest.peers[RESIDENT],
                CONTROLLER,
                resident,
            )
            .await
        };
        let now = exec::block_height();
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
        if !(who == g.tech
            || (g.stage == 1 && who == g.leader)
            || (g.stage == 2 && g.committee.contains(&who))
            || (g.stage == 3
                && g.enrollment.get(&resident).is_some_and(|v| {
                    v.0 == who
                        && voter == Some((who, v.1))
                        && now >= v.2.saturating_add(g.notice_blocks())
                        && v.3 > now
                })))
        {
            return None;
        }
        let revoked = g.revoked;
        g.open(
            (
                self.0.binding.manifest.spec.0,
                self.0.binding.manifest.peers[ROOT],
                exec::program_id(),
            ),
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
        let m = state.motions.get(&digest)?;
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
        let now = self.0.clean();
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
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
        let g = &*state;
        Some(
            g.archive
                .last_key_value()
                .map_or((0, [0; 32]), |(&seq, (id, _))| (seq, *id)),
        )
    }
    #[export]
    pub fn execute(&mut self, digest: [u8; 32]) -> bool {
        let now = self.0.clean();
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
        let Some(m) = g.motions.get(&digest) else {
            return false;
        };
        if !m.live(g, now) || !m.quorum() || m.ready == 0 || now < m.ready {
            return false;
        }

        match m.action {
            LIMITS => {
                let Some((parent, start, values)) = limit_terms(m.manifest) else {
                    return false;
                };
                if start.saturating_sub(now) <= g.notice_blocks()
                    || !dispatch(
                        self.0.binding.manifest.peers[manifest::WORLD],
                        UPDATE_LIMITS,
                        (digest, parent, start, values),
                    )
                {
                    return false;
                }
                // Record dispatch only. World independently validates the parent
                // and notice period. Never overwrite last workshop authorization.
                g.motions.get_mut(&digest).unwrap().done = now;
                return true;
            }
            GRANT => {
                if now < g.delivery
                    || g.revoked
                    || (g.manifest != [0; 32] && g.manifest != m.manifest)
                {
                    return false;
                }

                g.manifest = m.manifest;
                g.delivery = now.saturating_add(g.delivery_blocks()).min(m.until);
            }
            REVOKE => {
                if g.revoked || g.manifest != m.manifest {
                    return false;
                }
                g.revoked = true;
                g.delivery = 0;
            }
            REPLACE => {
                if g.stage != 3 || !g.revoked || g.sealed.is_some() || g.transition.is_some() {
                    return false;
                }
                let Some(end) = now.checked_add(40) else {
                    return false;
                };
                let next = successor(g.candidate, digest);
                g.transition = Some((digest, next, now + g.notice_blocks(), end));
            }
            _ => return false,
        }
        let action = m.action;
        g.motions.get_mut(&digest).unwrap().done = now;
        if action != REPLACE {
            g.last = digest;
        }
        drop(state);
        if action == REPLACE {
            self.relay_plan();
        } else {
            self.relay_decision();
        }
        true
    }
    #[export]
    pub fn relay_decision(&mut self) -> bool {
        let now = self.0.clean();
        let g = self.0.polity.borrow();
        let Some(m) = g.motions.get(&g.last) else {
            return false;
        };
        if m.done == 0 || (!g.revoked && now >= g.delivery) {
            return false;
        }
        dispatch(
            self.0.binding.manifest.peers[ROOT],
            DECISION,
            (g.last, g.manifest, m.action, g.delivery),
        )
    }
    #[export]
    pub fn transition(&self) -> Option<([u8; 32], ActorId, u32, u32)> {
        self.0.polity.borrow().transition
    }
    #[export]
    pub fn relay_plan(&mut self) -> bool {
        self.0.clean();
        let state = self.0.polity.borrow();
        let g = &*state;
        let Some(plan) = g.transition else {
            return false;
        };
        g.sealed.is_none() && dispatch(self.0.binding.manifest.peers[ROOT], PLAN, plan)
    }
    #[export]
    pub fn record_abort(&mut self, digest: [u8; 32]) -> bool {
        let now = self.0.clean();
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
        if !self.0.binding.manifest.matches(ROOT, msg::source())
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
        let now = self.0.clean();
        let mut state = self.0.polity.borrow_mut();
        let g = &mut *state;
        let Some((id, next, stop, end)) = g.transition else {
            return false;
        };
        let record = (digest, target, checkpoint, at);
        if !self.0.binding.manifest.matches(ROOT, msg::source())
            || (digest, target) != (id, next)
            || !(stop..end).contains(&at)
            || at > now
            || checkpoint == [0; 32]
            || g.sealed.is_some_and(|s| s != record)
        {
            return false;
        }
        g.sealed = Some(record);
        true
    }
    #[export]
    pub fn writer(&self) -> Option<(ActorId, u32, Option<([u8; 32], ActorId, [u8; 32], u32)>)> {
        let state = self.0.polity.borrow();
        let g = &*state;
        if g.manifest == [0; 32] {
            return None;
        }
        Some((
            g.sealed.map_or(g.candidate.2, |s| s.1),
            if g.sealed.is_some() { 2 } else { 1 },
            g.sealed,
        ))
    }
    #[export]
    pub fn schedule_treasury_burn(&mut self, proposal: [u8; 32], amount: u128, delay: u32) -> bool {
        self.0.clean();
        let treasury = self.0.binding.manifest.peers[TREASURY];
        let g = self.0.polity.borrow();
        if treasury == ActorId::zero()
            || proposal == [0; 32]
            || amount == 0
            || !(g.stage == 1 && msg::source() == g.leader)
        {
            return false;
        }
        dispatch(treasury, SCHEDULE_BURN, (proposal, amount, delay))
    }
    #[export]
    pub fn cancel_treasury_burn(&mut self, proposal: [u8; 32]) -> bool {
        self.0.clean();
        let treasury = self.0.binding.manifest.peers[TREASURY];
        let g = self.0.polity.borrow();
        if treasury == ActorId::zero()
            || proposal == [0; 32]
            || !(g.stage == 1 && msg::source() == g.leader)
        {
            return false;
        }
        dispatch(treasury, CANCEL_BURN, proposal)
    }
    #[export]
    pub fn update_limits(&mut self, parent: u32, start: u32, values: limits::Limits) -> bool {
        let now = self.0.clean();
        let g = self.0.polity.borrow();
        if g.stage != 1
            || msg::source() != g.leader
            || !limits::valid(values)
            || parent == 0
            || parent == u32::MAX
            || start.saturating_sub(now) <= g.notice_blocks()
        {
            return false;
        }
        let decision: Hash = msg::id().into();
        dispatch(
            self.0.binding.manifest.peers[manifest::WORLD],
            UPDATE_LIMITS,
            (decision, parent, start, values),
        )
    }

    #[export]
    pub fn schedule_world_rules(
        &mut self,
        proposal: [u8; 32],
        parent: u32,
        start: u32,
        prices: (u128, u128, u128, u128, u128),
        burns: (u16, u16, u16, u16, u16),
        windows: (u32, u32, u32, u32, u32, u32, u32),
    ) -> bool {
        self.0.clean();
        let g = self.0.polity.borrow();
        if proposal == [0; 32] || !(g.stage == 1 && msg::source() == g.leader) {
            return false;
        }
        let peers = self.0.binding.manifest.peers;
        let args = (proposal, parent, start, prices, burns, windows);
        let ok = dispatch(peers[manifest::WORLD], SCHEDULE_RULES, args)
            && dispatch(peers[LAND], SCHEDULE_RULES, args)
            && dispatch(peers[RESIDENT], SCHEDULE_RULES, args);
        if ok && peers[MESSAGE] != ActorId::zero() {
            let _ = dispatch(peers[MESSAGE], SET_WINDOWS, (windows.3, windows.4));
        }
        ok
    }
}
fn successor(p: Proposal, digest: Hash) -> ActorId {
    address(
        p.0,
        Hasher::digest((b"MAW/Production/v1", p.2, digest).encode()).into(),
    )
}
