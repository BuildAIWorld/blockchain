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
        #[cfg(feature = "metering")]
        if self.probe.retained(key) {
            return true;
        }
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
    fn sale_mask(&self, ids: &[Id], now: u32) -> u8 {
        ids.iter().enumerate().fold(0, |bits, (i, id)| {
            bits | ((self.plots.get(id).is_some_and(|p| now < p.until) as u8) << i)
        })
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
        if scope != (0, 1)
            || ids.is_empty()
            || ids.len() > MAX_BATCH
            || (action == 2) != (value > 0)
        {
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
            && (action == 2
                || s.plots
                    .get(&id)
                    .is_some_and(|p| p.rights.revision == revision))
            && match action {
                2 => {
                    value == r.buy * ids.len() as u128
                        && s.sale_mask(&ids, now) == mask
                        && s.buy(token, &ids, now)
                }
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
        if value != 0 {
            s.funds.open(key, req.source, req.opened, value);
            s.funds.orders.get_mut(&key).unwrap().terms = (
                expected.1,
                end,
                token,
                if ok { r.buy } else { 0 },
                ids,
                now,
                now,
                b.manifest.spec.3,
                mask,
            );
            s.disburse(key);
        }
        #[cfg(feature = "metering")]
        {
            if req.local {
                return CommandReply::new(ok);
            }
            if ok {
                s.probe.retain(key, terms)
            }
        }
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
    ) -> CommandReply<bool> {
        self.execute(nonce, token, expected, end, scope, ids, (2, mask, 0, 0, 0))
            .await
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
