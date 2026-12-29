// Ordered, exact-key archive. Each bucket has one active writer. Full programs
// seal before rollover. A missing reply never proves absence.
use crate::*;
include!("../../shared/archive.rs");
const COMPACT: [u8; 16] = 0x474d011050698ff371b1681300000000u128.to_be_bytes();
const RELEASE: [u8; 16] = 0x474d0110b90bf91ba434a1d301000000u128.to_be_bytes();

#[derive(Default)]
pub struct Activities {
    len: u64,
    hot: BTreeMap<u64, activity_log::Row>,
}
impl activity_log::Rows for Activities {
    fn get(&self, id: u64) -> Option<&activity_log::Row> {
        self.hot.get(&id)
    }
    fn len(&self) -> u64 {
        self.len
    }
    fn push(&mut self, row: activity_log::Row) {
        self.len = self.len.checked_add(1).unwrap();
        self.hot.insert(self.len, row);
    }
}

pub(crate) fn trade(serial: u64) -> Vec<u8> {
    (2u8, serial).encode()
}
fn event(index: u64) -> Vec<u8> {
    (1u8, index).encode()
}
impl State {
    fn room(&self) -> bool {
        self.inflight.len() + self.receipts.len() < LIMIT
            && self.inflight.len() + self.activity.0.hot.len() + self.purchases.len() < LIMIT
    }

    fn trade_id(&self, key: Key) -> Option<u64> {
        let r = self.receipts.get(&key)?;
        if r.0 != 25 || !matches!(r.1, 2 | 3) {
            return None;
        }
        let id = r.3[0];
        let row = &self.assets.trade.orders[&id];
        assert!(row.0 == key && row.1.5 == r.1);
        Some(id)
    }
    fn archived_row(&self, key: Key) -> Option<Vec<u8>> {
        let r = self.receipts.get(&key)?;
        let o = self.funds.orders.get(&key);
        let p = self.purchases.get(&key);
        if self.inflight.contains_key(&key)
            || r.1 == 1
            || p.is_some_and(|p| p.result.is_none())
            || o.is_some_and(|o| {
                o.closed.is_none() || o.payments.iter().any(|p| p.message.is_none())
            })
        {
            return None;
        }
        Some((r, o, p, self.releases.get(&key)).encode())
    }
    fn evict(&mut self, key: Key, expected: &[u8]) -> bool {
        if self.archived_row(key).as_deref() != Some(expected) {
            return false;
        }
        if let Some(id) = self.trade_id(key) {
            self.assets.trade.orders.remove(&id).unwrap();
        }
        self.purchases.remove(&key);
        self.funds.orders.remove(&key);
        self.releases.remove(&key);
        self.receipts.remove(&key);
        self.archive.changed = self.archive.changed.checked_add(1).unwrap();
        true
    }

    pub fn can_create(&self) -> bool {
        let f = &self.funds;
        let protected = f
            .pending
            .saturating_add(f.due)
            .saturating_add(f.burn_locked)
            .saturating_add(self.shards.advances)
            .saturating_add(self.archive.checking);
        exec::value_available().saturating_sub(protected) >= exec::env_vars().existential_deposit
    }
    pub fn compact_later(&self, key: Key) {
        if self.activity.0.hot.len() >= 128
            && let Some(&i) = self.activity.0.hot.keys().next()
        {
            let _ = msg::send_bytes_with_gas(
                exec::program_id(),
                (COMPACT, key, i).encode(),
                50_000_000_000,
                0,
            );
        }
        if self.receipts.len() >= 128 {
            let _ = msg::send_bytes_with_gas(
                exec::program_id(),
                (COMPACT, key, 0u64).encode(),
                60_000_000_000,
                0,
            );
        }
    }
}

pub struct Records<'a>(pub &'a Land);
#[service]
impl Records<'_> {
    #[export]
    pub fn route(&self, group: u8) -> Option<ActorId> {
        self.0
            .state
            .borrow()
            .archive
            .heads
            .get(&u64::from(group))
            .copied()
    }
    #[export]
    pub fn pending(&self) -> (u32, u32, u64, Vec<(ActorId, u128)>, Vec<u64>) {
        let s = self.0.state.borrow();
        (
            s.receipts.len() as u32,
            s.activity.0.hot.len() as u32,
            s.archive.changed,
            s.receipts.first_keys(32),
            s.activity.0.hot.keys().take(32).copied().collect(),
        )
    }
    // SCALE snapshot of a closed settlement or of a source activity. Full
    // original order, purchase, receipt and release fields survive eviction.
    #[export]
    pub async fn lookup(&mut self, key: (ActorId, u128), serial: u64) -> Option<Vec<u8>> {
        require_zero_value();
        let k = if serial == 0 {
            if let Some(bytes) = self.0.state.borrow().archived_row(key) {
                return Some(bytes);
            }
            order(key)
        } else {
            if let Some(row) = self.0.state.borrow().activity.0.hot.get(&serial) {
                return Some(row.encode());
            }
            event(serial)
        };
        self.0.stored(&k).await.expect("history unavailable")
    }
    #[export]
    pub async fn compact(&mut self, key: (ActorId, u128), serial: u64) -> bool {
        require_zero_value();
        if !self.0.binding.active() {
            return false;
        }
        if serial == 0 {
            let Some(bytes) = self.0.state.borrow().archived_row(key) else {
                return false;
            };
            // Guarantee a release acknowledgement before evicting the only
            // local copy used by Recovery.Close.
            let release = {
                let s = self.0.state.borrow();
                let r = &s.receipts[&key];
                s.releases
                    .get(&key)
                    .copied()
                    .or_else(|| {
                        s.funds
                            .orders
                            .get(&key)
                            .map(|o| (o.source, o.terms.2, o.terms.1))
                    })
                    .map(|(id, token, end)| (id, r.0, token, end))
            };
            if let Some(request) = release
                && calls::ask::<_, bool>(
                    self.0.binding.manifest.peers[manifest::RESIDENT],
                    RELEASE,
                    6,
                    request,
                )
                .await
                    != Some(true)
            {
                return false;
            }
            let issue = {
                let s = self.0.state.borrow();
                s.trade_id(key)
                    .map(|id| (id, s.assets.trade.orders[&id].encode()))
            };
            if let Some((id, data)) = issue
                && !self.0.save(trade(id), &data).await
            {
                return false;
            }
            if !self.0.save(order(key), &bytes).await {
                return false;
            }
            return self.0.state.borrow_mut().evict(key, &bytes);
        }
        let Some(bytes) = self
            .0
            .state
            .borrow()
            .activity
            .0
            .hot
            .get(&serial)
            .map(Encode::encode)
        else {
            return false;
        };
        if !self.0.save(event(serial), &bytes).await {
            return false;
        }
        self.0
            .state
            .borrow_mut()
            .activity
            .0
            .hot
            .remove(&serial)
            .is_some()
    }
}

#[cfg(test)]
impl State {
    pub(crate) fn check_trade_eviction(&mut self, key: Key, serial: u64) {
        if self.assets.trade.orders[&serial].1.5 == 1 {
            assert!(self.archived_row(key).is_none());
            assert!(!self.evict(key, &[]));
            return;
        }
        assert_eq!(self.trade_id(key), Some(serial));
        let bytes = self.archived_row(key).unwrap();
        assert!(!self.evict(key, &bytes[1..]));
        assert!(self.evict(key, &bytes));
        assert!(!self.evict(key, &bytes));
        assert!(self.assets.trade.orders.get(&serial).is_none());
    }
}

#[test]
#[ignore = "export actual closed order and activity bytes to LAND_HISTORY_ROWS"]
fn closed_history_load() {
    use activity_log::Rows;
    use std::io::{BufWriter, Write};
    let f = std::fs::File::create_new(std::env::var_os("LAND_HISTORY_ROWS").unwrap()).unwrap();
    let mut out = BufWriter::new(f);
    let mut digest = Blake2s256::new();
    let mut s = State::default();
    let actor = ActorId::new([1; 32]);
    let project = ActorId::new([2; 32]);
    let unit = s.rules.at(1).buy;
    let burns = s.rules.at(1).burns();
    let mut bytes = 0u64;
    let mut peak = 0;
    for n in 1..=1_000_000u32 {
        assert!(s.room());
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
        assert!(s.archived_row(key).is_none());
        assert!(s.complete_purchase(&facts, key, (true, id, 0, n), n));
        s.activity
            .0
            .push((2, source, key, 1, n, vec![id].encode(), Some(source)));
        s.funds
            .finish(key, &s.receipts[&key], project, burns, source, n);
        assert!(!s.funds.attempt(key, 0, n, |_, _| None));
        assert!(s.archived_row(key).is_none());
        assert!(s.funds.attempt(key, 0, n, |_, _| Some(source)));
        assert!(s.funds.balanced());
        if n % 128 == 0 || n == 1_000_000 {
            peak = peak.max(
                s.receipts.encoded_size()
                    + s.purchases.encoded_size()
                    + s.funds.encoded_size()
                    + s.activity.0.hot.encoded_size(),
            );
            for k in s.receipts.first_keys(128) {
                let serial = k.1 as u64;
                let raw = s.archived_row(k).unwrap();
                assert!(!s.evict(k, &raw[1..]));
                let activity = s.activity.0.hot[&serial].encode();
                for (key, b) in [(order(k), &raw), (event(serial), &activity)] {
                    let record = (key, b).encode();
                    out.write_all(&(record.len() as u32).to_le_bytes()).unwrap();
                    out.write_all(&record).unwrap();
                    bytes += record.len() as u64;
                    digest.update(record);
                }
                assert!(s.evict(k, &raw));
                assert!(!s.evict(k, &raw));
                s.activity.0.hot.remove(&serial).unwrap();
            }
            assert!(
                s.receipts.is_empty()
                    && s.funds.orders.is_empty()
                    && s.purchases.is_empty()
                    && s.activity.0.hot.is_empty()
            );
        }
    }
    out.flush().unwrap();
    assert_eq!(s.archive.changed, 1_000_000);
    println!(
        "closed={} peak={} after={} bytes={} hash={}",
        s.archive.changed,
        peak,
        s.receipts.encoded_size()
            + s.purchases.encoded_size()
            + s.funds.encoded_size()
            + s.activity.0.hot.encoded_size(),
        bytes,
        sails_rs::hex::encode(digest.finalize())
    );
}
