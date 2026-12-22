use crate::*;
use rules::Version;
impl Geography {
    #[cfg(not(feature = "colocated"))]
    pub fn record_release(&mut self, _: action::Request) {}
    pub fn settle_by(&self) -> u32 {
        self.deadline
    }
    #[cfg(not(feature = "colocated"))]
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
        true
    }
    pub fn round_rules(&self) -> Version {
        self.rules.get(self.round_version).expect("round version")
    }
}
pub fn schedule(round: u32, window: u32) {
    let entry = Rounds::METHODS
        .iter()
        .find(|m| m.name == "Settle")
        .unwrap()
        .entry_id;
    let mut data = SailsMessageHeader::v1(World::SERVICES[9].1.interface_id(), entry, 0)
        .to_bytes()
        .to_vec();
    round.encode_to(&mut data);
    // Reserve for eight settlement callbacks, including conflict releases.
    msg::send_bytes_with_gas_delayed(exec::program_id(), data, 95_000_000_000, 0, window)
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
        Vec<Id>,
        Option<(u32, Vec<Id>, u128)>,
    ) {
        let s = self.0.state.borrow();
        (
            exec::block_height(),
            s.round,
            s.deadline,
            s.grid.revealed,
            s.burn,
            s.pending.get(&token).cloned().unwrap_or_default(),
            s.last.get(&token).cloned(),
        )
    }
    #[export]
    pub fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.0.state.borrow().draw(round)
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
    pub fn settle(&mut self, round: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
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
                self.0.binding.manifest.identity(),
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
        let keys: Vec<_> = s.registrations.values().copied().collect();
        s.settle(seed, h, now);
        #[cfg(not(feature = "colocated"))]
        let won: Vec<_> = keys
            .iter()
            .flat_map(|k| s.receipts[k].3.iter().copied())
            .collect();
        #[cfg(not(feature = "colocated"))]
        s.forward(&self.0.binding, &won);
        for key in keys {
            s.disburse(key);
            s.finish_action(&self.0.binding, key);
        }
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
            for k in keys {
                s.disburse(k);
                s.finish_action(&self.0.binding, k);
            }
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
