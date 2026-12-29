use crate::*;
use rules::Version;
impl Geography {
    pub fn record_release(&mut self, _: action::Request) {}
    pub fn settle_by(&self) -> u32 {
        self.deadline
    }
    pub fn finish_action(&mut self, b: &Binding, key: Key) -> bool {
        let Some(r) = self.receipts.get(&key) else {
            return false;
        };
        if r.1 == 1 {
            return false;
        }
        let Some(o) = self.funds.orders.get(&key) else {
            return false;
        };
        action::release(b, o.source, r.0, o.terms.2, o.terms.1)
    }
    pub fn open_round(&mut self, now: u32) -> bool {
        let r = self.rules.at(now);
        let Some(end) = now.checked_add(r.window) else {
            return false;
        };
        if self.deadline != 0
            || end.checked_add(r.window + r.priority).is_none()
            || self.rules.pending(now).is_some_and(|start| start < end)
        {
            return false;
        }
        self.deadline = end;
        self.round_version = r.id;
        self.samples.entry(self.round).or_default().extra.terms = (now, end, r.id);
        self.round_capacity = self.capacity_at(now).0;
        true
    }
    pub fn round_rules(&self) -> Version {
        self.rules.get(self.round_version).expect("round version")
    }
}
pub fn schedule(round: u32, window: u32) {
    post(round, window, "Sample");
    post(round, window + 2, "Settle");
}
fn post(round: u32, window: u32, method: &str) {
    let entry = Rounds::METHODS
        .iter()
        .find(|m| m.name == method)
        .unwrap()
        .entry_id;
    let mut data = SailsMessageHeader::v1(World::SERVICES[9].1.interface_id(), entry, 0)
        .to_bytes()
        .to_vec();
    round.encode_to(&mut data);
    msg::send_bytes_with_gas_delayed(exec::program_id(), data, 12_000_000_000, 0, window)
        .expect("schedule");
}
pub struct Rounds<'a>(pub &'a World);
#[service]
impl Rounds<'_> {
    #[export]
    pub fn status(
        &self,
        token: u64,
    ) -> (
        u32,
        u32,
        u32,
        u64,
        u128,
        Vec<Point>,
        Option<(u32, Vec<Point>, u128)>,
    ) {
        let s = self.0.state.borrow();
        (
            exec::block_height(),
            s.round,
            s.deadline,
            s.grid.revealed,
            s.burn,
            s.pending
                .get(&token)
                .map(|v| to_points(v))
                .unwrap_or_default(),
            s.last
                .get(&token)
                .map(|(round, v, fee)| (*round, to_points(v), *fee)),
        )
    }
    #[export]
    pub fn round_terms(&self) -> (u32, u32, Option<u32>) {
        let s = self.0.state.borrow();
        let now = exec::block_height();
        let r = if s.deadline == 0 {
            s.rules.at(now)
        } else {
            s.round_rules()
        };
        (r.id, r.window, s.rules.pending(now))
    }
    #[export]
    pub fn inputs(
        &self,
        round: u32,
    ) -> (
        u32,
        [u8; 32],
        Option<(u32, u32, [u8; 32])>,
        Option<(u32, u32, [u8; 32])>,
    ) {
        let s = self.0.state.borrow();
        s.samples
            .get(&round)
            .map(|a| (a.activity.len() as u32, a.digest, a.first, a.last))
            .unwrap_or_default()
    }
    #[export]
    pub fn activity(&self, round: u32, start: u32) -> Vec<(MessageId, u32, u64, u64, Point, u128)> {
        let s = self.0.state.borrow();
        s.samples
            .get(&round)
            .map(|a| {
                a.activity
                    .iter()
                    .skip(start as usize)
                    .take(32)
                    .map(|&(a, b, c, d, k, f)| (a, b, c, d, to_point(k), f))
                    .collect()
            })
            .unwrap_or_default()
    }
    #[export]
    pub fn witness(&self, round: u32) -> Option<(u64, u32, Option<[[u8; 16]; 3]>)> {
        let s = self.0.state.borrow();
        let r = s.samples.get(&round)?;
        Some((r.sealed_ms, sampling::target(r.sealed_ms)?, r.signature))
    }
    #[export]
    pub fn sample(&mut self, round: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let Some(row) = take_sample(&s, round, 0) else {
            return;
        };
        let r = s.samples.entry(round).or_default();
        if r.first.is_none() {
            r.first = Some(row);
            r.sealed_ms = exec::block_timestamp();
        }
    }
    // H+2 freezes the second runtime input. Only the verifier can close the round.
    #[export]
    pub fn settle(&mut self, round: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let Some(row) = take_sample(&s, round, 2) else {
            return;
        };
        if let Some(record) = s.samples.get_mut(&round) {
            record.last.get_or_insert(row);
        }
    }
    #[export]
    pub fn submit(&mut self, round: u32, pulse: u32, signature: [[u8; 16]; 3]) {
        // Deterministic address of the stateless quicknet verifier.
        const BEACON: [u8; 32] = [
            13, 112, 3, 23, 75, 119, 119, 242, 218, 42, 216, 5, 138, 69, 212, 160, 99, 218, 111,
            177, 129, 0, 223, 245, 202, 52, 246, 241, 31, 84, 118, 57,
        ];
        assert!(msg::source() == ActorId::new(BEACON));
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        if s.round != round || s.deadline == 0 {
            return;
        }
        let now = exec::block_height();
        let end = s.deadline;
        let window = s.round_rules().window;
        let Some((seed, terrain, h)) = s.samples.get_mut(&round).and_then(|r| {
            r.finish(
                self.0.binding.manifest.salt,
                round,
                end,
                pulse,
                signature,
                now,
                window,
                exec::block_timestamp(),
            )
        }) else {
            return;
        };
        let keys: Vec<_> = s.registrations.values().copied().collect();
        s.settle_with_terrain(seed, terrain, h, now);
        let won: Vec<_> = keys
            .iter()
            .flat_map(|k| s.receipts[k].3.iter().copied())
            .collect();
        // A missing delivery can be replayed independently from immutable rows.
        for batch in won.chunks(DELIVERY_ROWS) {
            s.forward(&self.0.binding, batch);
        }
        s.stage(round);
        for key in keys {
            s.disburse_to(key, self.0.binding.manifest.peers[manifest::TREASURY]);
            s.finish_action(&self.0.binding, key);
        }
        s.dispatch_regions();
    }
    #[export]
    pub fn expire(&mut self, nonce: u128, round: u32) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let key = (msg::source(), nonce);
        let now = exec::block_height();
        if nonce == 0
            || !self.0.binding.active()
            || !s.lifecycle.permits(5, now)
            || s.receipts.contains_key(&key)
            || s.inflight.contains_key(&key)
        {
            return false;
        }
        let version = s.rules.at(now).id;
        let ok = if let Some(keys) = s.expire_round(round, now) {
            s.release_read();
            for k in keys {
                s.disburse_to(k, self.0.binding.manifest.peers[manifest::TREASURY]);
                s.finish_action(&self.0.binding, k);
            }
            s.dispatch_regions();
            true
        } else {
            false
        };
        s.receipts.insert(
            key,
            (5, if ok { 2 } else { 0 }, round, vec![], 0, 0, version),
        );
        ok
    }
}

fn take_sample(s: &Geography, round: u32, offset: u32) -> Option<sampling::Sample> {
    let now = exec::block_height();
    if s.round != round || s.deadline == 0 || now != s.deadline + offset {
        return None;
    }
    let subject = match offset {
        0 => *b"MAW/survey/37/first.............",
        2 => *b"MAW/survey/37/last..............",
        _ => return None,
    };
    let (seed, height) = exec::random(subject).ok()?;
    (seed != [0; 32]).then_some((now, height, seed))
}
