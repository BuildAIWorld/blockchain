use super::*;

impl Genesis {
    pub(super) fn registration(&self) -> (ActorId, u32, u32, u32) {
        self.binding.status()
    }
    pub(super) fn request_binding(&self) -> bool {
        let s = self.state.borrow();
        self.binding.attest((
            self.world.0,
            self.birth,
            self.codes,
            self.developer,
            (s.lifecycle.emergency, s.lifecycle.governance),
            header("Enroll"),
            header("Grant"),
        ))
    }
    pub(super) fn grant(&self, partition: u32, generation: u32, start: u32) -> bool {
        require_zero_value();
        self.binding.accept(
            msg::source(),
            (partition, generation),
            start,
            exec::block_height(),
        )
    }
    pub(super) fn modules(
        &self,
    ) -> Vec<(
        u8,
        ActorId,
        [u8; 32],
        u16,
        u16,
        u8,
        u32,
        Option<ActorId>,
        Option<ActorId>,
    )> {
        let s = self.state.borrow();
        let next = s
            .lifecycle
            .archive
            .and_then(|_| s.lifecycle.notice.map(|n| n.0));
        vec![
            (
                1,
                self.world.1,
                self.codes[0],
                DEPLOYMENT,
                protocol::SCHEMA,
                1,
                self.binding.status().3,
                None,
                next,
            ),
            (
                2,
                self.birth,
                self.codes[1],
                DEPLOYMENT,
                4,
                2,
                self.binding.status().3,
                None,
                None,
            ),
        ]
    }
    pub(super) fn lifecycle(
        &self,
    ) -> (
        u8,
        u32,
        ActorId,
        ActorId,
        Vec<(u8, u32, u32, String)>,
        Option<(ActorId, [u8; 32], [u8; 32], u32, u32, u32)>,
        Option<(u32, [u8; 32])>,
    ) {
        let s = self.state.borrow();
        let life = &s.lifecycle;
        let now = exec::block_height();
        (
            life.phase(now),
            now,
            life.emergency,
            life.governance,
            life.pauses
                .iter()
                .map(|(&k, (a, b, text))| (k, *a, *b, text.clone()))
                .collect(),
            life.notice,
            life.archive,
        )
    }
    pub(super) fn pause(&self, module: u8, blocks: u32, reason: String) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        self.state.borrow_mut().lifecycle.pause(
            msg::source(),
            exec::block_height(),
            module,
            blocks,
            reason,
        )
    }
    pub(super) fn announce(&self, next: ActorId, code: [u8; 32], proposal: [u8; 32]) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        let now = exec::block_height();
        ![self.world.1, self.birth, self.developer].contains(&next)
            && s.rules.pending(now).is_none()
            && s.lifecycle
                .announce(msg::source(), now, next, code, proposal)
    }
    pub(super) fn checkpoint(&self) -> Option<[u8; 32]> {
        // Ordinary worlds have no governance and cannot enter the draining phase.
        if !cfg!(feature = "rehearsal") {
            return None;
        }
        let s = self.state.borrow();
        if let Some((_, hash)) = s.lifecycle.archive {
            return Some(hash);
        }
        if s.lifecycle.phase(exec::block_height()) != 2 {
            return None;
        }
        s.checkpoint(self.world)
    }
    pub(super) fn archive(&self, proposal: [u8; 32], digest: [u8; 32]) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        self.state.borrow_mut().archive(
            msg::source(),
            self.world,
            exec::block_height(),
            proposal,
            digest,
        )
    }
    pub(super) fn manifest(
        &self,
    ) -> (
        ([u8; 32], ActorId),
        u16,
        (u16, u32, u64, u16, u16),
        (u64, u64),
        (u16, u32),
    ) {
        (
            self.world,
            protocol::SCHEMA,
            (
                protocol::PLOT_METRES,
                SIDE,
                CAP,
                protocol::GRID_VERSION,
                protocol::TERRAIN_VERSION,
            ),
            (WOOD, ORE),
            (protocol::MODEL_VERSION, MODEL_COUNT),
        )
    }
    pub(super) fn rules(&self) -> (u32, u128, u128, u128, u128, u32, u32, u32, u8, u8) {
        let r = self.state.borrow().rules.at(exec::block_height());
        (
            r.id,
            r.explore,
            r.buy,
            r.birth,
            r.transfer,
            r.priority,
            r.window,
            r.ttl,
            MAX_BATCH as u8,
            MAX_PLAYERS as u8,
        )
    }
    pub(super) fn rule_version(
        &self,
        id: u32,
    ) -> Option<(
        u32,
        [u8; 32],
        [u8; 32],
        (u128, u128, u128, u128),
        (u32, u32, u32),
    )> {
        self.state
            .borrow()
            .rules
            .get(id)
            .map(|r| (r.start, r.proposal, r.digest, r.prices(), r.windows()))
    }
    pub(super) fn schedule_rules(
        &self,
        proposal: [u8; 32],
        parent: u32,
        start: u32,
        prices: (u128, u128, u128, u128),
        windows: (u32, u32, u32),
    ) -> bool {
        require_zero_value();
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        cfg!(feature = "rehearsal")
            && self.state.borrow_mut().schedule_rules(
                self.world,
                msg::source(),
                exec::block_height(),
                proposal,
                parent,
                start,
                prices,
                windows,
            )
    }
    pub(super) fn object_id(&self, kind: u8, id: u64) -> Option<([u8; 32], ActorId, u8, u64)> {
        self.state
            .borrow()
            .exists(kind, id)
            .then_some((self.world.0, self.world.1, kind, id))
    }
    pub(super) fn can_act(
        &self,
        caller: ActorId,
        subject: (u8, u64),
        expected: (u64, u32),
        action: u8,
    ) -> bool {
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        self.state
            .borrow()
            .authorized(caller, subject, expected, action, exec::block_height())
    }
    pub(super) fn config(&self) -> (u32, u64, Vec<Id>, u128, u128, u32, u32, u8, ActorId) {
        let r = self.state.borrow().rules.at(exec::block_height());
        (
            SIDE,
            CAP,
            self.state.borrow().centers.clone(),
            r.explore,
            r.buy,
            r.priority,
            r.window,
            MAX_BATCH as u8,
            self.developer,
        )
    }
}
