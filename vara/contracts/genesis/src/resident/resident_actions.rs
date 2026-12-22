use crate::*;

impl Genesis {
    pub(crate) fn protection(
        &self,
        token: u64,
    ) -> (
        u64,
        Option<(ActorId, u32)>,
        Option<(ActorId, u32, u32, u32)>,
        Option<u32>,
    ) {
        let s = self.state.borrow();
        let sec = &s.security;
        (
            sec.revision(token),
            sec.guards.get(&token).copied(),
            sec.changes.get(&token).copied(),
            s.people
                .handovers
                .active(token, exec::block_height())
                .map(|_| s.people.handovers.ready[&token]),
        )
    }
    pub(crate) fn protect(
        &self,
        nonce: u128,
        action: u8,
        token: u64,
        expected: (u64, u64),
        target: ActorId,
        delay: u32,
        ticket: u64,
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        if !self.binding.active(scope) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        let key = (msg::source(), nonce);
        if nonce == 0
            || s.receipts.contains_key(&key)
            || !(security::PROPOSE..=security::CLEANUP).contains(&action)
        {
            return false;
        }
        let deposit = s.people.handovers.deposit(token);
        let result = s.guard_action(
            key.0,
            action,
            token,
            expected,
            target,
            delay,
            ticket,
            exec::block_height(),
        );
        if let Some(payer) = result {
            if payer != ActorId::zero() {
                s.disburse(deposit.expect("veto deposit"));
            }
        } else if s.lifecycle.phase(exec::block_height()) >= 2 {
            return false;
        }
        let r = s.rules.at(exec::block_height());
        let round = s.round;
        s.receipts.insert(
            key,
            (
                action,
                if result.is_some() { 2 } else { 0 },
                round,
                vec![],
                0,
                0,
                r.id,
            ),
        );
        result.is_some()
    }
    pub(crate) fn offer_terms(&self, token: u64) -> Option<(u64, u32, u128)> {
        let s = self.state.borrow();
        let h = &s.people.handovers;
        let ticket = h.active(token, exec::block_height())?.3;
        let version = s.receipts.get(&h.deposit(token)?)?.6;
        Some((ticket, version, s.rules.get(version)?.transfer))
    }
    pub(crate) fn controller(&self, token: u64) -> Option<(ActorId, u64)> {
        let s = self.state.borrow();
        s.people
            .serials
            .get(&token)
            .map(|wallet| (*wallet, s.people.version(token)))
    }
    pub(crate) fn census(&self) -> (ActorId, u64, u64, u16) {
        let s = self.state.borrow();
        (
            self.birth,
            s.people.records.len() as u64,
            s.habitable,
            protocol::SCHEMA,
        )
    }
    pub(crate) fn birth_rules(&self) -> (u128, Vec<u64>) {
        let s = self.state.borrow();
        (
            s.rules.at(exec::block_height()).birth,
            s.people.origins.to_vec(),
        )
    }
    pub(crate) fn resident(
        &self,
        who: ActorId,
    ) -> Option<(u64, Id, u32, u64, MessageId, String, u32, u8)> {
        let s = self.state.borrow();
        s.people
            .records
            .get(&s.people.token(who))
            .map(|(_, r, _)| r.clone())
    }
    pub(crate) fn account(&self, serial: u64) -> Option<ActorId> {
        self.state.borrow().people.serials.get(&serial).copied()
    }
    pub(crate) fn owner_of(&self, token: u64) -> ActorId {
        self.state.borrow().people.holder(token)
    }
    pub(crate) fn balance_of(&self, who: ActorId) -> u64 {
        (self.state.borrow().people.token(who) != 0) as u64
    }
    pub(crate) fn token_of(&self, who: ActorId) -> u64 {
        self.state.borrow().people.token(who)
    }
    pub(crate) fn token_metadata(
        &self,
        token: u64,
    ) -> Option<(
        ActorId,
        ActorId,
        ActorId,
        (u64, Id, u32, u64, MessageId, String, u32, u8),
    )> {
        let s = self.state.borrow();
        let (signer, record, _) = s.people.records.get(&token)?;
        let (source, birth) = (self.world.1, self.birth);
        Some((*signer, source, birth, record.clone()))
    }
    pub(crate) fn handovers(
        &self,
        who: ActorId,
    ) -> (
        u64,
        bool,
        Option<(u64, ActorId, ActorId, u64, u32)>,
        Vec<(u64, ActorId, ActorId, u64, u32)>,
        u32,
    ) {
        let s = self.state.borrow();
        let p = &s.people;
        let now = exec::block_height();
        let h = &p.handovers;
        (
            h.history.len(),
            p.minted.contains_key(&who),
            h.active(p.token(who), now),
            h.inbox(who, now),
            s.rules.at(now).ttl,
        )
    }
    pub(crate) fn transfer_at(
        &self,
        index: u64,
    ) -> Option<(u64, ActorId, ActorId, u32, MessageId)> {
        self.state
            .borrow()
            .people
            .handovers
            .history
            .get(index)
            .copied()
    }
    pub(crate) fn handover(
        &self,
        nonce: u128,
        action: u8,
        token: u64,
        target: ActorId,
        ticket: u64,
        expected: (u64, u32),
        valid_before: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        let mut s = self.state.borrow_mut();
        let sender = msg::source();
        let now = exec::block_height();
        let value = msg::value();
        if s.lifecycle.phase(now) >= 2 && !s.lifecycle.permits(action, now)
            || nonce == 0
            || !(7..=10).contains(&action)
            || s.receipts.contains_key(&(sender, nonce))
        {
            return CommandReply::new(false).with_value(value);
        }
        if now >= valid_before
            || !s.authorized(sender, (protocol::RESIDENT, token), expected, action, now)
        {
            if s.lifecycle.phase(now) >= 2 {
                return CommandReply::new(false).with_value(value);
            }
            let r = s.rules.at(exec::block_height());
            let round = s.round;
            s.receipts
                .insert((sender, nonce), (action, 0, round, vec![], 0, value, r.id));
            s.account_value(
                (sender, nonce),
                msg::id(),
                value,
                self.developer,
                expected.1,
                valid_before,
                token,
                0,
            );
            return CommandReply::new(false);
        }
        let deposit = s.people.handovers.deposit(token);
        // A late timer must never refund a replacement offer or strand its predecessor.
        if action == transfers::OFFER {
            if s.expire_offer(token, None, now).is_some() {
                s.disburse(deposit.expect("expired deposit"));
            }
        }
        // During draining even a rejected exit must leave the checkpoint stable.
        if s.lifecycle.phase(now) == 2
            && (value != 0
                || !s
                    .people
                    .handovers
                    .active(token, now)
                    .is_some_and(|o| o.2 == target && o.3 == ticket))
        {
            return CommandReply::new(false).with_value(value);
        }
        let outcome = s.handover_request(
            (sender, nonce),
            action,
            token,
            target,
            ticket,
            now,
            msg::id(),
            value,
        );
        s.account_value(
            (sender, nonce),
            msg::id(),
            value,
            self.developer,
            expected.1,
            valid_before,
            token,
            0,
        );
        match outcome {
            transfers::Result::Rejected => return CommandReply::new(false),
            transfers::Result::Held(number) => schedule(
                "ExpireOffer",
                (token, number),
                9_000_000_000,
                s.rules.at(now).ttl,
            ),
            transfers::Result::Paid | transfers::Result::Refund(_) => {
                s.disburse(deposit.expect("handover deposit"))
            }
        }
        CommandReply::new(true)
    }
    pub(crate) fn handover_fee(&self) -> u128 {
        self.state.borrow().rules.at(exec::block_height()).transfer
    }
    pub(crate) fn expire_offer(&self, token: u64, ticket: u64) -> bool {
        require_zero_value();
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        let deposit = s.people.handovers.deposit(token);
        if s.expire_offer(token, Some(ticket), exec::block_height())
            .is_some()
        {
            s.disburse(deposit.expect("expired deposit"));
            return true;
        }
        false
    }
    pub(crate) fn enroll(
        &self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: Id,
        name: String,
        model: u32,
        gender: u8,
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
    ) -> bool {
        self.register_birth(
            who,
            message,
            nonce,
            tile,
            name,
            model,
            gender,
            quoted,
            valid_before,
            scope,
            (0, catalog::original(model).unwrap_or_default()),
        )
    }
}
