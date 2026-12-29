// World never discards an order required by an unsealed round. Journey
// snapshots are keyed by the original revision, independent of the latest move.
use crate::*;
include!("../../shared/archive.rs");
const COMPACT: [u8; 16] = 0x474d01109eb55983a1ccc6cd00000000u128.to_be_bytes();
const RELEASE: [u8; 16] = 0x474d0110b90bf91ba434a1d301000000u128.to_be_bytes();
pub(crate) fn visit(source: MessageId) -> Vec<u8> {
    (1u8, source).encode()
}
pub(crate) fn journey(token: u64, seq: u64) -> Vec<u8> {
    (2u8, token, seq).encode()
}
type Release = (MessageId, u8, u64, u32);
type Ready = (Vec<u8>, Option<(u64, u64)>, Option<Release>);

impl Geography {
    pub(crate) fn compact_later(&self, key: Key, source: Option<MessageId>) {
        if self.receipts.len() + self.visits.results.len() >= 128 {
            let _ = msg::send_bytes_with_gas(
                exec::program_id(),
                (COMPACT, key, source).encode(),
                85_000_000_000,
                0,
            );
        }
    }
    pub(crate) fn room(&self) -> bool {
        self.travel.residents.len() + self.inflight.len() < LIMIT
            && self.inflight.len() + self.receipts.len() + self.visits.results.len() < LIMIT
    }
    pub(crate) fn can_create(&self) -> bool {
        let f = &self.funds;
        let protected = f
            .pending
            .saturating_add(f.due)
            .saturating_add(f.burn_locked)
            .saturating_add(self.archive.checking);
        exec::value_available().saturating_sub(protected) >= exec::env_vars().existential_deposit
    }
    fn ready(&self, key: Key, source: Option<MessageId>) -> Option<Ready> {
        if let Some(id) = source {
            let (outcome, moved) = self.visits.results.get(&visit::source_key(id))?;
            return Some((outcome.encode(), *moved, None));
        }
        let r = self.receipts.get(&key)?;
        if r.1 == 1
            || self.inflight.contains_key(&key)
            || self
                .atlas
                .journal(r.2)
                .is_some_and(|j| j.3.iter().any(|&(_, a, n)| (a, n) == key))
        {
            return None;
        }
        let o = self.funds.orders.get(&key);
        if o.is_some_and(|o| o.closed.is_none() || o.payments.iter().any(|p| p.message.is_none())) {
            return None;
        }
        let moved = o.and_then(|o| {
            let t = o.trip.as_ref()?;
            (t.arrival_revision != t.origin.1).then_some((o.terms.2, t.arrival_revision))
        });
        Some((
            (r, o).encode(),
            moved,
            o.map(|o| (o.source, r.0, o.terms.2, o.terms.1)),
        ))
    }
    fn evict(&mut self, key: Key, source: Option<MessageId>, expected: &Ready) -> bool {
        if self.ready(key, source).as_ref() != Some(expected) {
            return false;
        }
        if let Some(at) = expected.1 {
            self.travel.keys.remove(&visit::trip_key(at)).unwrap();
            self.visits.journeys.remove(&visit::trip_key(at));
        }
        if let Some(id) = source {
            self.visits.results.remove(&visit::source_key(id));
        } else {
            self.funds.orders.remove(&key);
            self.receipts.remove(&key);
        }
        self.archive.changed = self.archive.changed.checked_add(1).unwrap();
        true
    }
}

pub struct WorldRecords<'a>(pub &'a World);
#[service]
impl WorldRecords<'_> {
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
    pub fn pending(&self) -> (u32, u32, u64, Vec<(ActorId, u128)>, Vec<MessageId>) {
        let s = self.0.state.borrow();
        (
            s.receipts.len() as u32,
            s.visits.results.len() as u32,
            s.archive.changed,
            s.receipts.first_keys(32),
            s.visits
                .results
                .first_keys(32)
                .into_iter()
                .map(|(id, _)| MessageId::new(id.into()))
                .collect(),
        )
    }
    #[export]
    pub async fn lookup(
        &mut self,
        key: (ActorId, u128),
        source: Option<MessageId>,
    ) -> Option<Vec<u8>> {
        require_zero_value();
        if let Some(r) = self.0.state.borrow().ready(key, source) {
            return Some(r.0);
        }
        self.0
            .stored(&source.map(visit).unwrap_or_else(|| order(key)))
            .await
            .expect("history unavailable")
    }
    #[export]
    pub async fn compact(&mut self, key: (ActorId, u128), source: Option<MessageId>) -> bool {
        require_zero_value();
        if !self.0.binding.active() {
            return false;
        }
        let Some(row) = self.0.state.borrow().ready(key, source) else {
            return false;
        };
        if let Some(req) = row.2
            && calls::ask::<_, bool>(
                self.0.binding.manifest.peers[manifest::RESIDENT],
                RELEASE,
                6,
                req,
            )
            .await
                != Some(true)
        {
            return false;
        }
        if let Some((token, seq)) = row.1 {
            let Some(j) = self.0.state.borrow().journey_row(token, seq) else {
                return false;
            };
            if !self.0.save(journey(token, seq), &j.encode()).await {
                return false;
            }
        }
        if !self
            .0
            .save(source.map(visit).unwrap_or_else(|| order(key)), &row.0)
            .await
        {
            return false;
        }
        self.0.state.borrow_mut().evict(key, source, &row)
    }
}

#[test]
fn refunds_block_archiving_until_successfully_enqueued() {
    let mut s = Geography::create([31; 32]);
    let at = s.centers[0];
    s.travel.birth(1, at, 1);
    let key = (ActorId::new([8; 32]), 1);
    let project = ActorId::new([9; 32]);
    let message = MessageId::new([1; 32]);
    assert_eq!(
        s.travel_request(
            key,
            1,
            (at, 0),
            None,
            Some((1, vec![at + 3])),
            (1, 1, mobility::FARE_VERSION, mobility::FOOT, 100),
            rules::FEE,
            2,
            2,
            message,
            project
        ),
        Some(0)
    );
    assert!(s.ready(key, None).is_none());
    s.funds.finish(
        key,
        &s.receipts[&key],
        project,
        s.rules.at(2).burns(),
        message,
        2,
    );
    // A drain between a failed payment and its retry must not lose the refund.
    let gov = ActorId::new([3; 32]);
    s.lifecycle.configure(gov, (1, 10, 10, 10));
    assert!(s.lifecycle.announce(gov, 2, project, [1; 32], [2; 32]));
    assert_eq!(s.lifecycle.phase(2), 1);
    assert!(!s.funds.attempt(key, 0, 2, |_, _| None));
    assert!(s.ready(key, None).is_none());
    assert_eq!(s.lifecycle.phase(3), 2);
    assert!(!s.lifecycle.permits(1, 3));
    assert!(s.lifecycle.permits(5, 3));
    assert!(s.funds.attempt(key, 0, 3, |payer, value| {
        assert_eq!((payer, value), (key.0, rules::FEE));
        Some(MessageId::new([2; 32]))
    }));
    let row = s.ready(key, None).unwrap();
    assert!(s.evict(key, None, &row));
    assert!(!s.evict(key, None, &row));
    assert!(
        !s.funds
            .attempt(key, 0, 4, |_, _| core::panic!("duplicate refund"))
    );
    assert!(s.funds.balanced());
    assert_eq!(s.funds.refunded, rules::FEE);
}

#[cfg(test)]
fn trip_stream(n: u64, mut write: impl FnMut(&[u8])) {
    let mut s = Geography::create([31; 32]);
    let c = s.centers[0];
    let actor = ActorId::new([8; 32]);
    let project = ActorId::new([9; 32]);
    s.travel.birth(1, c, 1);
    let route = (2, vec![1]);
    let (_, fare) = s.validate_route(c, &route).unwrap();
    let size = |s: &Geography| {
        s.funds.encoded_size() + s.receipts.encoded_size() + s.travel.encoded_size()
    };
    let mut peak = 0;
    for seq in 1..=n {
        let key = (actor, u128::from(seq.reverse_bits()));
        let now = seq as u32 + 1;
        let id = MessageId::new(Blake2s256::digest(seq.to_le_bytes()).into());
        assert!(s.room());
        assert_eq!(
            s.travel_request(
                key,
                1,
                (c, seq - 1),
                Some(route.clone()),
                None,
                (1, 1, mobility::FARE_VERSION, mobility::FOOT, now + 100),
                fare,
                now,
                now,
                id,
                project
            ),
            Some(2)
        );
        assert!(s.ready(key, None).is_none());
        s.funds.finish(
            key,
            &s.receipts[&key],
            project,
            s.rules.at(now).burns(),
            id,
            now,
        );
        for i in 0..s.funds.orders[&key].payments.len() {
            assert!(s.ready(key, None).is_none());
            assert!(s.funds.attempt(key, i as u8, now, |_, _| Some(id)));
        }
        if seq % 128 == 0 || seq == n {
            peak = peak.max(size(&s));
            for k in s.receipts.first_keys(128) {
                let mut row = s.ready(k, None).unwrap();
                let (token, rev) = row.1.unwrap();
                let j = s.journey_row(token, rev).unwrap();
                assert_eq!(
                    (token, rev, j.0, j.3, j.4, j.7),
                    (
                        1,
                        (k.1 as u64).reverse_bits(),
                        k,
                        (to_point(c), rev - 1),
                        to_point(c),
                        fare
                    )
                );
                write(&(order(k), &row.0).encode());
                write(&(journey(token, rev), j.encode()).encode());
                row.0[0] ^= 1;
                assert!(!s.evict(k, None, &row));
                row.0[0] ^= 1;
                assert!(s.evict(k, None, &row));
                assert!(!s.evict(k, None, &row));
                assert!(s.journey_row(token, rev).is_none());
            }
            assert!(
                s.funds.balanced()
                    && s.funds.orders.is_empty()
                    && s.receipts.is_empty()
                    && s.travel.keys.is_empty()
            );
            assert_eq!(s.travel.position(1), Some((c, seq, now, Some(key))));
        }
    }
    assert_eq!(s.archive.changed, n);
    println!(
        "trips={n} peak={peak} after={} travel={}",
        size(&s),
        s.travel.encoded_size()
    );
}
#[test]
fn current_position_outlives_all_prior_trip_rows() {
    trip_stream(257, |_| {});
}
#[test]
#[ignore = "export a million paid journeys and all order keys"]
fn closed_trips_load() {
    use std::io::{BufWriter, Write};
    let mut out = BufWriter::new(
        std::fs::File::create_new(std::env::var_os("WORLD_HISTORY_ROWS").unwrap()).unwrap(),
    );
    let mut hash = Blake2s256::new();
    let mut bytes = 0;
    trip_stream(1_000_000, |record| {
        out.write_all(&(record.len() as u32).to_le_bytes()).unwrap();
        out.write_all(record).unwrap();
        hash.update(record);
        bytes += record.len();
    });
    out.flush().unwrap();
    println!(
        "bytes={bytes} hash={}",
        sails_rs::hex::encode(hash.finalize())
    );
}
