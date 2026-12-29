use crate::*;
pub struct Operations<'a>(pub &'a Land);
impl State {
    pub fn record_release(&mut self, req: action::Request) {
        let (key, _, (_, id, _, _, until, v), _) = req.ticket;
        self.shards.release(key);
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
        self.compact_later(key);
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
        ids: Vec<CoordinateKey>,
        op: (u8, u8, u32, u32, u64),
    ) -> CommandReply<bool> {
        let (action, mask, remaining, count, revision) = op;
        let value = msg::value();
        let key = (msg::source(), nonce);
        let b = &self.0.binding;
        if scope != (0, 1)
            || ids.is_empty()
            || ids.contains(&CoordinateKey::MAX)
            || ids.len() > MAX_BATCH
            || value != 0
        {
            return CommandReply::new(false).with_value(value);
        }
        let terms = (action, token, expected.0, expected.1, end, value);
        if !self.0.fresh(key).await || !self.0.state.borrow().shards.available(2) {
            return CommandReply::new(false);
        }
        let Some(req) = action::Request::begin(self.0, key, terms, (&ids, op)) else {
            return CommandReply::new(false).with_value(value);
        };
        self.0.state.borrow_mut().shards.hold(key, 2, 0);
        let granted = req.check().await;
        let facts = if granted {
            self.0.facts(&ids).await
        } else {
            None
        };
        let view = if facts.is_some() {
            self.0.view(&ids, token).await
        } else {
            None
        };
        let mut s = self.0.state.borrow_mut();
        if !req.take(&mut s) {
            return CommandReply::new(false);
        }
        let now = exec::block_height();
        let r = s.rules.at(now);
        let id = ids[0];
        let ready = view.is_some();
        if let Some(view) = view {
            view.install(&mut s);
        }
        let ok = granted
            && ready
            && now < end
            && expected.1 == r.id
            && s.lifecycle.permits(action, now)
            && s.title_at(id).rights.revision == revision
            && facts.as_ref().is_some_and(|facts| match action {
                3 => s.harvest(facts, token, id, mask, remaining, count, now),
                4 => s.prepare(facts, token, id),
                _ => false,
            });
        if ok {
            s.stage(&ids, token)
        } else {
            s.stage(&[], 0)
        }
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
        if ok {
            let result = if action == 3 {
                (id, mask, count).encode()
            } else {
                id.encode()
            };
            s.activity.emit(
                b.manifest.peers[WORLD],
                action,
                req.source,
                key,
                token,
                now,
                result,
            );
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
        plots: Vec<Point>,
        expected: (u64, u32),
        end: u32,
        mask: Vec<u8>,
        scope: (u32, u32),
        ride: ((Point, u64), (u16, Vec<u8>), u128),
    ) -> CommandReply<bool> {
        let value = msg::value();
        let key = (msg::source(), nonce);
        let terms = (2, token, expected.0, expected.1, end, value);
        if scope != (0, 1)
            || value == 0
            || !valid_purchase(plots.len(), &mask)
            || plots
                .iter()
                .enumerate()
                .any(|(i, v)| plots[..i].contains(v))
            || ride.1.0 > limits::HARD.4
            || ride.1.1.len() > usize::from(limits::HARD.4).div_ceil(4)
        {
            return CommandReply::new(false).with_value(value);
        }
        let ids: Vec<_> = plots.into_iter().map(to_key).collect();
        let ride = ((to_key(ride.0.0), ride.0.1), ride.1, ride.2);
        if ids.contains(&CoordinateKey::MAX) || ride.0.0 == CoordinateKey::MAX {
            return CommandReply::new(false).with_value(value);
        }
        if !self.0.fresh(key).await || !self.0.state.borrow().shards.available(ids.len()) {
            return CommandReply::new(false).with_value(value);
        }
        let Some(req) = action::Request::begin(self.0, key, terms, (&ids, &mask, &ride)) else {
            return CommandReply::new(false).with_value(value);
        };
        self.0.state.borrow_mut().shards.hold(key, ids.len(), value);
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
            s.shards.hold(key, ids.len(), 0);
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
    ) -> Option<((bool, Option<Point>, u64, u32), Vec<u8>)> {
        self.0
            .state
            .borrow()
            .purchases
            .get(&key)?
            .result
            .as_ref()
            .map(|&((ok, k, rev, block), ref mask)| {
                ((ok, ok.then(|| to_point(k)), rev, block), mask.clone())
            })
    }
    #[export]
    pub async fn harvest(
        &mut self,
        nonce: u128,
        token: u64,
        plot: Point,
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
            vec![to_key(plot)],
            (3, kind, remaining, n, revision),
        )
        .await
    }
    #[export]
    pub async fn prepare_land(
        &mut self,
        nonce: u128,
        token: u64,
        plot: Point,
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
            vec![to_key(plot)],
            (4, 0, 0, 0, revision),
        )
        .await
    }
}

fn valid_purchase(count: usize, mask: &[u8]) -> bool {
    (1..=MAX_PURCHASE).contains(&count)
        && mask.len() == count.div_ceil(8)
        && (count % 8 == 0 || mask[count / 8] >> (count % 8) == 0)
}

#[test]
fn priority_masks_have_canonical_length_and_zero_padding() {
    for bits in 0..=u8::MAX {
        assert!(valid_purchase(8, &[bits]));
        assert_eq!(valid_purchase(7, &[bits]), bits < 128);
    }
    assert!(!valid_purchase(0, &[]));
    for n in 1..=1024usize {
        let mut mask = vec![0; n.div_ceil(8)];
        mask[(n - 1) / 8] = 1 << ((n - 1) % 8);
        assert!(valid_purchase(n, &mask));
        assert!(!valid_purchase(n, &mask[1..]));
        mask.push(0);
        assert!(!valid_purchase(n, &mask));
        mask.pop();
        if n % 8 != 0 {
            mask[n / 8] |= 1 << (n % 8);
            assert!(!valid_purchase(n, &mask));
        }
    }
    assert!(!valid_purchase(1025, &[0; 129]));
}
