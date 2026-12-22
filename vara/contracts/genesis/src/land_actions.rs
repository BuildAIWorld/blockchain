use super::*;

impl Genesis {
    pub(super) fn inventory(&self, who: ActorId) -> (u64, u64, u64) {
        let s = self.state.borrow();
        let [wood, ore] = s
            .inventory
            .get(&s.people.token(who))
            .copied()
            .unwrap_or_default();
        (s.harvests, wood, ore)
    }
    pub(super) fn supply(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        self.state.borrow().supply_rows()
    }
    pub(super) fn resources(&self) -> Vec<(u8, String, u8, String, u64, bool)> {
        vec![
            (0, "wood".into(), 1, "unit".into(), WOOD, false),
            (1, "ore".into(), 1, "unit".into(), ORE, false),
        ]
    }
    pub(super) fn title(&self, id: Id) -> Option<(i8, u8, u64, u64, u64, u8, u64, u64, u64)> {
        let s = self.state.borrow();
        let p = s.plots.get(&id)?;
        let r = &p.rights;
        let usage = if r.fixture != 0 {
            4
        } else if p.prepared {
            3
        } else if p.owner != 0 {
            2
        } else if p.sale {
            1
        } else {
            0
        };
        Some((
            p.elevation,
            usage,
            p.owner,
            r.jurisdiction,
            r.user,
            r.restrictions,
            r.revision,
            r.fixture,
            r.order,
        ))
    }
    pub(super) fn estate_order(
        &self,
        id: u64,
    ) -> Option<(
        Id,
        u64,
        u64,
        u32,
        u64,
        u64,
        u64,
        [u64; 2],
        (u16, u16),
        u8,
        [u64; 2],
        bool,
    )> {
        let s = self.state.borrow();
        let j = s.assets.jobs.get(&id)?;
        Some((
            j.plot,
            j.owner,
            j.version,
            j.until,
            j.buyer,
            j.buyer_epoch,
            j.kind,
            j.input,
            (j.rate, j.rule),
            j.outcome,
            j.recovered,
            j.demolished,
        ))
    }
    pub(super) fn rehearse_zone(
        &self,
        id: Id,
        revision: u64,
        country: u64,
        user: u64,
        limits: u8,
    ) -> bool {
        require_zero_value();
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        cfg!(feature = "rehearsal")
            && !cfg!(feature = "workshop")
            && msg::source() != ActorId::zero()
            && s.lifecycle.governance == msg::source()
            && s.lifecycle.permits(2, exec::block_height())
            && s.zone(id, revision, country, user, limits)
    }
    pub(super) fn rehearse_estate(
        &self,
        nonce: u128,
        token: u64,
        id: Id,
        revision: u64,
        op: u8,
        arg: u64,
        expected: (u64, u32),
    ) -> bool {
        require_zero_value();
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        let now = exec::block_height();
        let key = (msg::source(), nonce);
        if !cfg!(feature = "rehearsal")
            || cfg!(feature = "workshop")
            || nonce == 0
            || s.receipts.contains_key(&key)
            || s.lifecycle.archive.is_some()
            || !(assets::BUILD..=assets::EXPIRE).contains(&op)
        {
            return false;
        }
        let allowed = match op {
            assets::EXPIRE => true,
            assets::CANCEL => {
                s.people.token(key.0) == token
                    && expected == (s.people.version(token), s.rules.at(now).id)
            }
            _ => s.authorized(
                key.0,
                (protocol::RESIDENT, token),
                expected,
                if matches!(op, assets::LIST | assets::TAKE) {
                    2
                } else {
                    4
                },
                now,
            ),
        };
        let ok = allowed && s.estate(token, id, revision, op, arg, now);
        if ok || s.lifecycle.phase(now) < 2 {
            let r = s.rules.at(exec::block_height());
            let round = s.round;
            s.receipts.insert(
                key,
                (op, if ok { 2 } else { 0 }, round, vec![id], 0, 0, r.id),
            );
        }
        ok
    }
    pub(super) fn harvest(
        &self,
        nonce: u128,
        token: u64,
        id: Id,
        kind: u8,
        remaining: u32,
        n: u32,
        revision: u64,
        expected: (u64, u32),
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self,
            nonce,
            token,
            expected,
            3,
            vec![id],
            (u32::MAX, 0),
            |s, who, _| {
                s.plots
                    .get(&id)
                    .is_some_and(|p| p.rights.revision == revision)
                    && s.harvest(who, id, kind, remaining, n)
            },
        )
    }
    pub(super) fn prepare_land(
        &self,
        nonce: u128,
        token: u64,
        id: Id,
        revision: u64,
        expected: (u64, u32),
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self,
            nonce,
            token,
            expected,
            4,
            vec![id],
            (u32::MAX, 0),
            |s, who, _| {
                s.plots
                    .get(&id)
                    .is_some_and(|p| p.rights.revision == revision)
                    && s.prepare(who, id)
            },
        )
    }
    pub(super) fn buy(
        &self,
        nonce: u128,
        token: u64,
        ids: Vec<Id>,
        expected: (u64, u32),
        valid_before: u32,
        priority_mask: u8,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self,
            nonce,
            token,
            expected,
            2,
            ids,
            (valid_before, priority_mask),
            |s, who, ids| {
                s.sale_mask(ids, exec::block_height()) == priority_mask
                    && s.buy(who, ids, exec::block_height())
            },
        )
    }
}
