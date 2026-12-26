use crate::*;
pub struct Operations<'a>(pub &'a Land);
impl State {
    pub fn record_release(&mut self, req: action::Request) {
        let (key, _, (_, id, _, _, until, v), _) = req.ticket;
        if v == 0 {
            self.releases.insert(key, (req.source, id, until));
        }
    }
    pub fn finish_action(&mut self, b: &Binding, key: Key) -> bool {
        let Some(r) = self.receipts.get(&key) else {
            return false;
        };
        if r.1 == 1 {
            return false;
        }
        if let Some(&(source, id, until)) = self.releases.get(&key) {
            return action::release(b, source, r.0, id, until);
        }
        self.funds
            .orders
            .get(&key)
            .is_some_and(|o| action::release(b, o.source, r.0, o.terms.2, o.terms.1))
    }
}
impl Operations<'_> {
    async fn execute(
        &self,
        nonce: u128,
        token: u64,
        expected: (u64, u32),
        end: u32,
        scope: (u32, u32),
        ids: Vec<Id>,
        op: (u8, u8, u32, u32, u64),
    ) -> CommandReply<bool> {
        let (action, mask, remaining, count, revision) = op;
        let value = msg::value();
        let key = (msg::source(), nonce);
        let b = &self.0.binding;
        if scope != (0, 1) || ids.is_empty() || ids.len() > MAX_BATCH || value != 0 {
            return CommandReply::new(false).with_value(value);
        }
        let terms = (action, token, expected.0, expected.1, end, value);
        let Some(req) = action::Request::begin(self.0, key, terms, (&ids, op)) else {
            return CommandReply::new(false).with_value(value);
        };
        let granted = req.check().await;
        let mut s = self.0.state.borrow_mut();
        if !req.take(&mut s) {
            return CommandReply::new(false);
        }
        let now = exec::block_height();
        let r = s.rules.at(now);
        let id = ids[0];
        let ok = granted
            && now < end
            && expected.1 == r.id
            && s.lifecycle.permits(action, now)
            && !ids.iter().any(|n| s.conflicts.contains_key(n))
            && s.plots
                .get(&id)
                .is_some_and(|p| p.rights.revision == revision)
            && match action {
                3 => s.harvest(token, id, mask, remaining, count),
                4 => s.prepare(token, id),
                _ => false,
            };
        s.receipts.insert(
            key,
            (
                action,
                if ok { 2 } else { 0 },
                0,
                ids.clone(),
                if ok { value } else { 0 },
                if ok { 0 } else { value },
                r.id,
            ),
        );
        s.finish_action(b, key);
        CommandReply::new(ok)
    }
}
#[service]
impl Operations<'_> {
    #[export]
    pub async fn buy(
        &mut self,
        nonce: u128,
        token: u64,
        ids: Vec<Id>,
        expected: (u64, u32),
        end: u32,
        mask: u8,
        scope: (u32, u32),
        ride: ((u64, u64), (u16, Vec<u8>), u128),
    ) -> CommandReply<bool> {
        let value = msg::value();
        let key = (msg::source(), nonce);
        let terms = (2, token, expected.0, expected.1, end, value);
        if scope != (0, 1)
            || value == 0
            || ids.is_empty()
            || !valid_purchase(ids.len(), mask)
            || ids.iter().enumerate().any(|(i, v)| ids[..i].contains(v))
            || ride.1.1.len() > 64
        {
            return CommandReply::new(false).with_value(value);
        }
        let Some(req) = action::Request::begin(self.0, key, terms, (&ids, mask, &ride)) else {
            return CommandReply::new(false).with_value(value);
        };
        let granted = req.check().await;
        {
            let b = &self.0.binding;
            let mut s = self.0.state.borrow_mut();
            if !req.take(&mut s) {
                return CommandReply::new(false);
            }
            let now = exec::block_height();
            let rules = s.rules.at(now);
            if !granted
                || now >= end
                || expected.1 != rules.id
                || !s.lifecycle.permits(2, now)
                || rules
                    .buy
                    .checked_mul(ids.len() as u128)
                    .and_then(|v| v.checked_add(ride.2))
                    != Some(value)
            {
                req.reject(&mut s, b.manifest.treasury());
                s.finish_action(b, key);
                return CommandReply::new(false);
            }
            s.open_purchase(req, ids, mask, ride, rules.buy, b.manifest.treasury());
        }
        self.0.resume(key).await;
        CommandReply::new(self.0.state.borrow().receipts[&key].1 == 2)
    }
    #[export]
    pub async fn resume_purchase(&mut self, key: (ActorId, u128)) -> bool {
        require_zero_value();
        self.0.resume(key).await
    }
    #[export]
    pub fn purchase_result(
        &self,
        key: (ActorId, u128),
    ) -> Option<((bool, u64, u64, u32), Vec<u8>)> {
        self.0.state.borrow().purchases.get(&key)?.result.clone()
    }
    #[export]
    pub async fn harvest(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        kind: u8,
        remaining: u32,
        n: u32,
        revision: u64,
        expected: (u64, u32),
        end: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        self.execute(
            nonce,
            token,
            expected,
            end,
            scope,
            vec![id],
            (3, kind, remaining, n, revision),
        )
        .await
    }
    #[export]
    pub async fn prepare_land(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        revision: u64,
        expected: (u64, u32),
        end: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        self.execute(
            nonce,
            token,
            expected,
            end,
            scope,
            vec![id],
            (4, 0, 0, 0, revision),
        )
        .await
    }
}

fn valid_purchase(count: usize, mask: u8) -> bool {
    (1..=MAX_PURCHASE).contains(&count) && (u16::from(mask) >> count) == 0
}

#[test]
fn all_eight_priority_bits_are_usable_only_for_full_orders() {
    for bits in 0..=u8::MAX {
        assert!(valid_purchase(8, bits));
        assert_eq!(valid_purchase(7, bits), bits < 128);
    }
    assert!(!valid_purchase(0, 0));
    assert!(!valid_purchase(9, 0));
}
