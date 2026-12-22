use super::*;

impl Genesis {
    pub(super) fn round_terms(&self) -> (u32, u32, Option<u32>) {
        let s = self.state.borrow();
        let now = exec::block_height();
        let r = if s.deadline == 0 {
            s.rules.at(now)
        } else {
            s.round_rules()
        };
        (r.id, r.window, s.rules.pending(now))
    }
    pub(super) fn status(
        &self,
        who: ActorId,
    ) -> (
        u32,
        u32,
        u32,
        u64,
        u128,
        u64,
        Vec<Id>,
        Option<(u32, Vec<Id>, u128)>,
    ) {
        let s = self.state.borrow();
        (
            exec::block_height(),
            s.round,
            s.deadline,
            s.grid.revealed,
            s.burn,
            s.sales,
            s.pending
                .get(&s.people.token(who))
                .cloned()
                .unwrap_or_default(),
            s.last.get(&s.people.token(who)).cloned(),
        )
    }
    pub(super) fn page(
        &self,
        start: Id,
    ) -> Vec<(
        Id,
        (ActorId, TokenId),
        (ActorId, TokenId),
        bool,
        i8,
        u32,
        u32,
        u32,
        u32,
        bool,
        [u32; 2],
        u8,
    )> {
        let s = self.state.borrow();
        s.plots
            .range(start..)
            .take(256)
            .map(|(&id, p)| {
                (
                    id,
                    (s.people.holder(p.discoverer), p.discoverer),
                    (s.people.holder(p.owner), p.owner),
                    p.sale,
                    p.elevation,
                    p.wood,
                    p.ore,
                    p.until,
                    p.round,
                    p.prepared,
                    p.initial,
                    neighbors(id).enumerate().fold(0u8, |mask, (bit, n)| {
                        mask | ((s.grid.active(n) as u8) << bit)
                    }),
                )
            })
            .collect()
    }
    pub(super) fn territory(&self) -> (u32, u64, u32, u64) {
        let s = self.state.borrow();
        (s.grid.side, s.grid.count(), s.grid.seed, s.prepared)
    }
    pub(super) fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.state.borrow().draw(round)
    }
    pub(super) fn register(
        &self,
        nonce: u128,
        token: u64,
        round: u32,
        ids: Vec<Id>,
        expected: (u64, u32),
        valid_before: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        // The v13 form has no signed origin or position revision.
        if DEPLOYMENT >= 23 || !self.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self,
            nonce,
            token,
            expected,
            1,
            ids,
            (valid_before, 0),
            |s, who, ids| {
                let now = exec::block_height();
                let accepted = s.accept(who, round, now, ids.to_vec());
                if accepted.len() != ids.len() {
                    return false;
                }
                if s.pending.is_empty() {
                    if !s.open_round(now) {
                        return false;
                    }
                    schedule("Settle", round, 22_000_000_000, s.round_rules().window);
                } else if s.round_version != s.rules.at(now).id {
                    return false;
                }
                s.pending.insert(who, accepted);
                s.registrations.insert(who, nonce);
                true
            },
        )
    }
    pub(super) fn settle(&self, round: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.state.borrow_mut();
        let now = exec::block_height();
        if s.round != round
            || s.deadline == 0
            || now < s.deadline
            || now >= s.deadline + s.round_rules().window
        {
            return;
        }
        // DEV native draw, version 1. No second draw or fallback on
        // failure. The runtime's source height is NOT the Gear deadline.
        let subject = Blake2s256::digest(
            (
                b"MAW/survey/v1",
                self.world,
                round,
                s.deadline,
                s.round_version,
            )
                .encode(),
        );
        let Ok((seed, h)) = exec::random(subject.into()) else {
            return;
        };
        if seed == [0; 32] {
            return;
        }
        let keys: Vec<_> = s
            .registrations
            .iter()
            .map(|(id, n)| (s.people.serials[id], *n))
            .collect();
        s.settle(seed, h, now);
        for key in keys {
            s.disburse(key);
        }
    }
    pub(super) fn expire(&self, nonce: u128, round: u32) -> CommandReply<bool> {
        execute(
            self,
            nonce,
            0,
            (0, RULE_VERSION),
            5,
            vec![],
            (u32::MAX, 0),
            |s, _, _| {
                let Some(keys) = s.expire_round(round, exec::block_height()) else {
                    return false;
                };
                for key in keys {
                    s.disburse(key);
                }
                true
            },
        )
    }
}
