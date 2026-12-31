use crate::*;
use rules::Version;
impl Geography {
    pub fn record_release(&mut self, req: action::Request) {
        self.archive.checking -= req.ticket.2.5;
    }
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
        if r.2 == 0 || r.1 == 0 {
            self.compact_later(key, None);
        }
        action::release(b, o.source, r.0, o.terms.2, o.terms.1)
    }
    pub fn open_round(&mut self, now: u32) -> bool {
        if self.round == 0 || self.deadline != 0 || !self.start_clock(now) {
            return false;
        }
        self.round_capacity = self.capacity_at(now).0;
        true
    }

    pub(crate) fn start_clock(&mut self, now: u32) -> bool {
        let r = self.rules.at(now);
        let Some(end) = now.checked_add(r.window) else {
            return false;
        };
        let Some(reveal) = end
            .checked_add(r.observation)
            .and_then(|h| h.checked_add(1))
        else {
            return false;
        };
        if reveal
            .checked_add(r.grace)
            .and_then(|h| h.checked_add(r.priority))
            .is_none()
            || self.rules.pending(now).is_some_and(|start| start < end)
        {
            return false;
        }
        self.deadline = end;
        self.round_version = r.id;
        let mut record = sampling::Record::default();
        // Half-open observation interval [H+1, T). The last sample does not
        // cut off other messages executing later in that same block.
        record.extra.terms = (end + 1, reveal, r.id);
        if self.round == 0 {
            self.samples.clear();
        }
        self.samples.push((self.round, record));
        true
    }

    pub fn expiry(&self) -> u32 {
        let r = self.round_rules();
        self.deadline + r.observation + 1 + r.grace
    }

    pub fn schedule_round(&self) {
        let r = self.round_rules();
        let last = r.window + r.observation;
        for (header, delay, gas) in [
            (SAMPLE, r.window + 1, 12_000_000_000),
            (SAMPLE, last, 12_000_000_000),
            (
                SETTLE,
                last + 1,
                if self.round == 0 {
                    180_000_000_000
                } else {
                    // Eight position flushes and releases alone reserve 368B.
                    // Leave room for stock, region delivery, archive and execution.
                    580_000_000_000
                },
            ),
        ] {
            msg::send_bytes_with_gas_delayed(
                exec::program_id(),
                if header == SAMPLE {
                    (header, self.round, self.deadline, delay == last).encode()
                } else {
                    (header, self.round, self.deadline).encode()
                },
                gas,
                0,
                delay,
            )
            .expect("schedule");
        }
    }
    pub fn round_rules(&self) -> Version {
        self.rules.get(self.round_version).expect("round version")
    }
}
// Match the exported Sails selectors in the build gate.
const SAMPLE: [u8; 16] = 0x474d01106aed6a8a386ad86404000000u128.to_be_bytes();
const SETTLE: [u8; 16] = 0x474d01106aed6a8a386ad86405000000u128.to_be_bytes();
pub struct Rounds<'a>(pub &'a World);
#[service]
impl Rounds<'_> {
    #[export]
    pub async fn status(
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
        let survey = self
            .0
            .location(token)
            .await
            .expect("position unavailable")
            .and_then(|l| l.survey);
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
            survey
                .as_ref()
                .map(|(round, v, fee)| (*round, to_points(v), *fee)),
        )
    }
    #[export]
    pub fn round_terms(&self) -> (u32, u32, u32, u32, Option<u32>) {
        let s = self.0.state.borrow();
        let now = exec::block_height();
        let r = if s.deadline == 0 {
            s.rules.at(now)
        } else {
            s.round_rules()
        };
        (r.id, r.window, r.observation, r.grace, s.rules.pending(now))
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
        s.sample_at(round)
            .map(|a| (a.activity.len() as u32, a.digest, a.first, a.last))
            .unwrap_or_default()
    }
    #[export]
    pub fn activity(&self, round: u32, start: u32) -> Vec<(MessageId, u32, u64, u64, Point, u128)> {
        let s = self.0.state.borrow();
        s.sample_at(round)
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
    pub fn sample(&mut self, round: u32, deadline: u32, last: bool) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        if !s.matches_clock(round, deadline) {
            return;
        }
        let record = s.sample_mut(round).unwrap();
        let (start, reveal, _) = record.extra.terms;
        let now = exec::block_height();
        let (slot, at, subject) = if last {
            (
                &mut record.last,
                reveal - 1,
                *b"MAW/survey/43/last..............",
            )
        } else {
            (
                &mut record.first,
                start,
                *b"MAW/survey/43/first.............",
            )
        };
        if now == at
            && slot.is_none()
            && let Ok((seed, source)) = exec::random(subject)
            && seed != [0; 32]
        {
            *slot = Some((now, source, seed));
        }
    }
    #[export]
    pub fn settle(&mut self, round: u32, deadline: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        if !s.matches_clock(round, deadline) {
            return;
        }
        let now = exec::block_height();
        let grace = s.round_rules().grace;
        let world = if round == 0 {
            [0; 32]
        } else {
            self.0.binding.manifest.salt
        };
        let Some((seed, terrain, h)) = s
            .sample_mut(round)
            .and_then(|r| r.finish(world, round, now, grace))
        else {
            return;
        };
        if round == 0 {
            s.generate(terrain);
            s.stage(0);
            s.deadline = 0;
            return;
        }
        let keys: Vec<_> = s.registrations.values().copied().collect();
        s.settle_with_terrain(seed, terrain, h, now);
        s.forward(&self.0.binding);
        s.stage(round);
        for key in keys {
            s.disburse_to(key, self.0.binding.manifest.peers[manifest::TREASURY]);
            s.finish_action(&self.0.binding, key);
            s.send_position(s.funds.orders[&key].terms.2);
        }
        s.dispatch_regions();
    }
    #[export]
    pub async fn expire(&mut self, nonce: u128, round: u32) -> bool {
        require_zero_value();
        let key = (msg::source(), nonce);
        if !self.0.fresh(key).await {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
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
                s.send_position(s.funds.orders[&k].terms.2);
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
        s.compact_later(key, None);
        ok
    }
}

impl Geography {
    fn matches_clock(&self, round: u32, deadline: u32) -> bool {
        self.round == round && deadline != 0 && self.deadline == deadline
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locked_windows_include_the_last_block_after_sampling() {
        for (r, k, d) in [(4, 4, 8), (7, 2, 3)] {
            let mut s = Geography::create([7; 32]);
            s.rules.configure_survey((r, k, d));
            assert!(!s.open_round(u32::MAX - r - k));
            assert!(s.open_round(100));
            let h = 100 + r;
            let t = h + k + 1;
            let n = s.round;
            assert!(s.matches_clock(n, h));
            assert!(!s.matches_clock(n, h + 1));
            assert!(!s.matches_clock(n + 1, h));
            assert_eq!(s.expiry(), t + d);
            let record = s.sample_mut(n).unwrap();
            assert_eq!(record.extra.terms, (h + 1, t, 1));
            record.first = Some((h + 1, 1, [1; 32]));
            record.last = Some((t - 1, 1, [2; 32]));
            for at in [h, h + 1, t - 1, t] {
                s.movement_event((MessageId::new([at as u8; 32]), at, 1, 3, 4, 0));
            }
            let record = s.sample_mut(n).unwrap();
            assert_eq!(
                record.activity.iter().map(|e| e.1).collect::<Vec<_>>(),
                [h + 1, t - 1]
            );
            assert!(record.finish([0; 32], n, t - 1, d).is_none());
            assert!(record.finish([0; 32], n, t, d).is_some());
            assert!(record.finish([0; 32], n, t + 1, d).is_none());
        }
    }

    #[test]
    fn genesis_windows_are_bound_and_missed_samples_only_restart_after_observation() {
        for timing in [(0, 4, 8), (4, 1, 8), (4, 4, 0), (u32::MAX, 2, 1)] {
            assert!(!manifest::valid_survey(timing));
        }
        let mut a = manifest::fixture();
        let initial = manifest::Manifest::derive(a);
        a.10 = (7, 2, 3);
        let custom = manifest::Manifest::derive(a);
        assert_ne!(initial.salt, custom.salt);
        let mut s = Geography::unopened(&[(0, 0)]);
        s.rules.configure_survey(a.10);
        assert!(s.start_clock(100));
        assert_eq!(s.sample_at(0).unwrap().extra.terms, (108, 110, 1));
        assert_eq!(s.expiry(), 113);
    }
}
