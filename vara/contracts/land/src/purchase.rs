// The original payment stays with Land through both authorization and travel.
// A missing reply is never interpreted as a failed journey.
use crate::*;
const VISIT: [u8; 16] = 0x474d0110c0d51360cafd7dc206000000u128.to_be_bytes();
type Ride = ((u64, u64), (u16, Vec<u8>), u128);
type Decision = (bool, u64, u64, u32);
#[derive(Encode)]
#[codec(crate=scale_codec)]
pub struct Purchase {
    epoch: u64,
    ride: Ride,
    pub result: Option<(Decision, Vec<u8>)>,
}

impl Land {
    pub async fn resume(&self, key: Key) -> bool {
        let b = &self.binding;
        let args = {
            let s = self.state.borrow();
            let Some(p) = s.purchases.get(&key) else {
                return false;
            };
            if p.result.is_some() {
                return false;
            }
            let o = &s.funds.orders[&key];
            let t = &o.terms;
            (
                o.source,
                key,
                t.2,
                p.ride.0,
                p.ride.1.clone(),
                (p.epoch, t.0, 1u16, 1u8, t.1),
                t.4.clone(),
                p.ride.2,
                t.5,
            )
        };
        let ids = args.6.clone();
        let Some(out) =
            calls::ask::<_, Decision>(b.manifest.peers[manifest::WORLD], VISIT, 8, args).await
        else {
            return false;
        };
        let facts = if out.0 {
            let Some(facts) = self.facts(&ids).await else {
                return false;
            };
            facts
        } else {
            Facts::default()
        };
        let view = if out.0 {
            let Some(view) = self.view(&ids, 0).await else {
                return false;
            };
            view
        } else {
            shards::View::default()
        };
        let mut s = self.state.borrow_mut();
        if !s.purchases.get(&key).is_some_and(|p| p.result.is_none()) {
            return false;
        }
        view.install(&mut s);
        s.shards.release(key);
        assert!(s.complete_purchase(&facts, key, out, exec::block_height()));
        let awarded = s.receipts[&key].3.clone();
        s.stage(&awarded, 0);
        if let Some((source, token, result)) = s.sale_activity(key) {
            s.activity.emit(
                b.manifest.peers[WORLD],
                2,
                source,
                key,
                token,
                exec::block_height(),
                result,
            );
        }
        let treasury = b.manifest.peers[manifest::TREASURY];
        s.disburse_to(key, treasury);
        s.finish_action(b, key);
        true
    }
}

impl State {
    fn sale_activity(&self, key: Key) -> Option<(MessageId, u64, Vec<u8>)> {
        let receipt = self.receipts.get(&key)?;
        if receipt.0 != 2 || receipt.1 != 2 || receipt.3.is_empty() {
            return None;
        }
        let o = &self.funds.orders[&key];
        let mut won = receipt.3.clone();
        won.sort_unstable();
        Some((o.source, o.terms.2, won.encode()))
    }
    pub fn open_purchase(
        &mut self,
        req: action::Request,
        ids: Vec<CoordinateKey>,
        mask: Vec<u8>,
        ride: Ride,
        unit: u128,
        project: ActorId,
    ) {
        let (key, _, (_, id, epoch, rule, end, value), _) = req.ticket;
        self.funds.open(key, req.source, req.opened, value);
        self.funds.orders.get_mut(&key).unwrap().terms =
            (rule, end, id, unit, ids, req.opened, end, project, mask);
        self.receipts.insert(key, (2, 1, 0, vec![], 0, 0, rule));
        self.purchases.insert(
            key,
            Purchase {
                epoch,
                ride,
                result: None,
            },
        );
    }
    // Codes: 0 awarded, 1 invalid trip, 2 unavailable, 3 sold, 4 priority
    // changed, 5 protected, 6 quote expired, 7 paused.
    pub fn complete_purchase(&mut self, facts: &Facts, key: Key, out: Decision, now: u32) -> bool {
        let Some(p) = self.purchases.get(&key) else {
            return false;
        };
        if p.result.is_some() {
            return false;
        }
        let fare = if out.0 { p.ride.2 } else { 0 };
        let o = &self.funds.orders[&key];
        let (version, end, token, unit, ids, _, _, _, mask) = o.terms.clone();
        let value = o.attached;
        let mut won = Vec::new();
        let mut reasons = Vec::new();
        let rules = self.rules.at(now);
        for (i, &id) in ids.iter().enumerate() {
            let reason = if !out.0 {
                1
            } else if now >= end || version != rules.id || rules.buy != unit {
                6
            } else if !self.lifecycle.permits(2, now) {
                7
            } else if let Some((discoverer, _, until, ..)) = facts.get(id) {
                if self.title_at(id).owner != 0 {
                    3
                } else if (now < until) != ((mask[i / 8] >> (i % 8)) & 1 == 1) {
                    4
                } else if now < until && discoverer != token {
                    5
                } else if self.buy(facts, token, &[id], now) {
                    won.push(id);
                    0
                } else {
                    2
                }
            } else {
                2
            };
            reasons.push(reason);
        }
        let paid = unit * won.len() as u128 + fare;
        self.funds.pending -= fare;
        self.funds.burn_locked += fare;
        self.funds.orders.get_mut(&key).unwrap().burn_locked = fare;
        self.receipts.insert(
            key,
            (
                2,
                if won.is_empty() { 0 } else { 2 },
                0,
                won,
                paid,
                value - paid,
                version,
            ),
        );
        self.purchases.get_mut(&key).unwrap().result = Some((out, reasons));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lost_middle_and_expired_orders_preserve_fare_once() {
        let mut s = State::default();
        let mut facts = Facts::default();
        for id in 1..=3 {
            assert!(facts.insert((id, 1, 1, 0, 1, [4, 1])))
        }
        assert!(s.buy(&facts, 2, &[2], 1));
        let unit = s.rules.at(1).buy;
        let actor = ActorId::new([1; 32]);
        for (n, arrived, now, expected) in [(1, true, 3, 2), (2, true, 5, 0), (3, false, 4, 0)] {
            let key = (actor, n);
            let req = action::Request {
                source: MessageId::new([n as u8; 32]),
                opened: 1,
                ticket: (
                    key,
                    (actor, actor, actor, 1),
                    (2, 1, 1, 1, 5, unit * 3 + 17),
                    [1; 32],
                ),
            };
            s.open_purchase(
                req,
                vec![1, 2, 3],
                vec![0],
                ((1, 0), (2, vec![5]), 17),
                unit,
                actor,
            );
            let out = (arrived, 3, 1, 3);
            assert!(s.complete_purchase(&facts, key, out, now));
            assert!(!s.complete_purchase(&facts, key, out, now));
            let receipt = &s.receipts[&key];
            assert_eq!(receipt.3.len(), expected);
            assert_eq!(
                s.sale_activity(key).map(|r| r.2),
                (expected > 0).then(|| vec![1u64, 3].encode())
            );
            let fare = if arrived { 17 } else { 0 };
            assert_eq!(receipt.4, unit * expected as u128 + fare);
            let burns = s.rules.get(receipt.6).unwrap().burns();
            s.funds.finish(key, receipt, actor, burns, req.source, now);
            assert_eq!(
                s.funds.orders[&key].burn_locked,
                unit * expected as u128 / 2 + fare
            );
            assert!(s.funds.balanced());
        }
        assert_eq!(s.sales, 3);
        assert_eq!(s.titles[&2].owner, 2);
    }

    #[test]
    fn priority_is_settled_and_replayed_through_the_last_byte() {
        let mut s = State::default();
        let mut facts = Facts::default();
        let actor = ActorId::new([1; 32]);
        let key = (actor, 3);
        let unit = s.rules.at(1).buy;
        let ids: Vec<_> = (1..=1024).collect();
        for &id in &ids {
            let until = if matches!(id, 8 | 9 | 10 | 1024) {
                4
            } else {
                0
            };
            assert!(facts.insert((id, 1, 1, until, 1, [0, 0])));
        }
        let mut mask = vec![0; 128];
        mask[0] = 128;
        mask[1] = 1; // Target 10 has an unexpected priority window.
        mask[127] = 128;
        let req = action::Request {
            source: MessageId::new([3; 32]),
            opened: 1,
            ticket: (
                key,
                (actor, actor, actor, 1),
                (2, 1, 1, 1, 5, unit * 1024 + 17),
                [1; 32],
            ),
        };
        s.open_purchase(
            req,
            ids,
            mask.clone(),
            ((0, 0), (1024, vec![0x55; 256]), 17),
            unit,
            actor,
        );
        assert_eq!(s.funds.orders[&key].terms.8, mask);
        let out = (true, 1024, 1, 3);
        assert!(s.complete_purchase(&facts, key, out, 3));
        assert!(!s.complete_purchase(&facts, key, out, 4));
        let result = &s.purchases[&key].result.as_ref().unwrap().1;
        assert_eq!(result.len(), 1024);
        assert_eq!(result[9], 4);
        for id in [8, 9, 1024] {
            assert_eq!(s.titles[&id].owner, 1);
        }
        assert_eq!(s.title_at(10).owner, 0);
        assert!(!s.titles.contains_key(&10));
        assert_eq!(s.receipts[&key].3.len(), 1023);
        assert_eq!(s.receipts[&key].4, unit * 1023 + 17);
        assert_eq!(s.receipts[&key].5, unit);
    }

    #[test]
    #[ignore = "one million actual purchase settlements, simulated peer delivery"]
    fn purchase_ledger_load() {
        let mut s = State::default();
        let actor = ActorId::new([1; 32]);
        let project = ActorId::new([2; 32]);
        let mut activity = log::Log::default();
        let unit = s.rules.at(1).buy;
        let burns = s.rules.at(1).burns();
        for n in 1..=1_000_000u32 {
            let id = to_key(((n % 1024) as i32, (n / 1024) as i32));
            let source = MessageId::new(Blake2s256::digest(n.encode()).into());
            let key = (actor, u128::from(n));
            let mut facts = Facts::default();
            assert!(facts.insert((id, 1, 1, 0, 1, [10, 2])));
            let req = action::Request {
                source,
                opened: n,
                ticket: (
                    key,
                    (actor, actor, actor, 1),
                    (2, 1, 1, 1, n + 5, unit),
                    [1; 32],
                ),
            };
            s.open_purchase(
                req,
                vec![id],
                vec![0],
                ((id, 0), (0, vec![]), 0),
                unit,
                project,
            );
            assert!(s.complete_purchase(&facts, key, (true, id, 0, n), n));
            assert!(!s.complete_purchase(&facts, key, (true, id, 0, n), n));
            let (original, token, bytes) = s.sale_activity(key).unwrap();
            activity.push((2u8, original, key, token, n, bytes, Some(source)));
            s.funds
                .finish(key, &s.receipts[&key], project, burns, source, n);
            assert!(!s.funds.attempt(key, 0, n, |_, _| None));
            assert!(s.funds.attempt(key, 0, n, |_, _| Some(source)));
            assert!(!s.funds.attempt(key, 0, n, |_, _| Some(source)));
            assert!(s.funds.balanced());
            if [1, 10_000, 100_000, 1_000_000].contains(&n) {
                println!(
                    "purchases={n} funds={} receipts={} purchases={} activity={} titles={}",
                    s.funds.encoded_size(),
                    s.receipts.encoded_size(),
                    s.purchases.encoded_size(),
                    activity.encoded_size(),
                    s.titles.encoded_size()
                );
            }
        }
    }
}
