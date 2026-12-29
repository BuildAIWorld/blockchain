#![cfg_attr(target_arch = "wasm32", no_std)]
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

#[path = "../../shared/manifest.rs"]
pub mod manifest;
use manifest::{Binding, GOVERNANCE, MESSAGE, ROOT, Registration, Spec, WORLD};
#[path = "../../shared/coordinates.rs"]
mod coordinates;
use coordinates::{Point, to_key, to_point};
pub const PRESENCE: [u8; 16] = 0x474d0110d93d1f96a2f0cc4402000000u128.to_be_bytes();
type Speech = (u64, u64, u64, u64, u64, u32, String);
type Line = (u64, u64, u64, u64, u64, u32, u64, String);
const LIMIT: u64 = 256;

struct History {
    cooldown: u32,
    proof_ttl: u32,
    last: collections::BTreeMap<u64, (u64, u32)>,
    sequence: u64,
    lines: Vec<Line>,
}
impl Default for History {
    fn default() -> Self {
        Self {
            cooldown: 5,
            proof_ttl: 120,
            last: Default::default(),
            sequence: 0,
            lines: Vec::new(),
        }
    }
}
impl History {
    fn rate(&self, serial: u64) -> (u64, u32) {
        self.last.get(&serial).copied().unwrap_or_default()
    }
    fn allows(&self, at: u32, s: &Speech) -> bool {
        let (serial, epoch, _, _, previous, until, text) = s;
        let last = self.rate(*serial);
        *serial != 0
            && *epoch != 0
            && *until > at
            && *until - at <= self.proof_ttl
            && *previous == last.0
            && (*previous == 0 || at.saturating_sub(last.1) >= self.cooldown)
            && self.sequence < u64::MAX - 1
            && text.len() <= 180
            && !text.trim().is_empty()
            && !text.chars().any(|c| {
                c.is_control() || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
            })
    }
    fn commit(&mut self, start: u32, now: u32, proof: (u32, u64), s: Speech) -> bool {
        let (at, time) = proof;
        // The await can interleave two submissions. Recheck the cursor at commit.
        if at < start || at > now || now >= s.5 || !self.allows(at, &s) {
            return false;
        }
        let (serial, epoch, plot, revision, _, _, text) = s;
        self.sequence += 1;
        let seq = self.sequence;
        self.last.insert(serial, (seq, at));
        let line = (seq, plot, serial, epoch, revision, at, time, text);
        if seq > LIMIT {
            self.lines[((seq - 1) % LIMIT) as usize] = line
        } else {
            self.lines.push(line)
        }
        true
    }
    fn page(&self, plot: u64, before: u64) -> Vec<Line> {
        let end = if before == 0 {
            self.sequence
        } else {
            self.sequence.min(before - 1)
        };
        (self.sequence.saturating_sub(LIMIT) + 1..=end)
            .rev()
            .map(|seq| &self.lines[((seq - 1) % LIMIT) as usize])
            .filter(|row| row.1 == plot)
            .take(8)
            .cloned()
            .collect()
    }
}

pub struct WorldMessage {
    binding: Binding,
    history: cell::RefCell<History>,
}
#[program]
impl WorldMessage {
    pub fn new(spec: Spec) -> Self {
        Self {
            binding: Binding::new(spec, MESSAGE),
            history: Default::default(),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn conversation(&self) -> Conversation<'_> {
        Conversation(self)
    }
}
fn presence(reply: &[u8]) -> Option<(u32, u64)> {
    let mut header = PRESENCE;
    header[14] = 7;
    let mut data = reply.strip_prefix(&header)?;
    let proof = Option::<(u32, u64)>::decode(&mut data).ok()??;
    data.is_empty().then_some(proof)
}

pub struct Conversation<'a>(&'a WorldMessage);
#[service]
impl Conversation<'_> {
    #[export]
    pub fn binding(&self) -> ActorId {
        self.0.binding.manifest.peers[WORLD]
    }
    #[export]
    pub fn rate(&self, serial: u64) -> (u64, u32) {
        self.0.history.borrow().rate(serial)
    }
    #[export]
    pub fn windows(&self) -> (u32, u32) {
        let h = self.0.history.borrow();
        (h.cooldown, h.proof_ttl)
    }
    #[export]
    pub fn set_windows(&mut self, cooldown: u32, proof_ttl: u32) -> bool {
        assert_eq!(msg::value(), 0);
        let m = &self.0.binding.manifest;
        if !self.0.binding.active()
            || cooldown == 0
            || proof_ttl == 0
            || !(m.matches(GOVERNANCE, msg::source()) || m.matches(ROOT, msg::source()))
        {
            return false;
        }
        let mut h = self.0.history.borrow_mut();
        h.cooldown = cooldown;
        h.proof_ttl = proof_ttl;
        true
    }
    #[export]
    pub fn messages(
        &self,
        plot: Point,
        before: u64,
    ) -> Vec<(u64, Point, u64, u64, u64, u32, u64, String)> {
        self.0
            .history
            .borrow()
            .page(to_key(plot), before)
            .into_iter()
            .map(|(a, k, b, c, d, e, f, g)| (a, to_point(k), b, c, d, e, f, g))
            .collect()
    }
    #[export]
    pub async fn say(&mut self, speech: (u64, u64, Point, u64, u64, u32, String)) -> bool {
        assert_eq!(msg::value(), 0);
        let plot = to_key(speech.2);
        if plot == u64::MAX {
            return false;
        }
        let speech = (
            speech.0, speech.1, plot, speech.3, speech.4, speech.5, speech.6,
        );
        let start = exec::block_height();
        if !self.0.binding.active() || !self.0.history.borrow().allows(start, &speech) {
            return false;
        }
        let mut data = PRESENCE.to_vec();
        (msg::source(), speech.0, speech.1, speech.2, speech.3).encode_to(&mut data);
        let Ok(future) =
            msg::send_bytes_for_reply(self.0.binding.manifest.peers[WORLD], data, 0, 0)
        else {
            return false;
        };
        let Ok(bytes) = future.await else {
            return false;
        };
        let Some(proof) = presence(&bytes) else {
            return false;
        };
        self.0
            .history
            .borrow_mut()
            .commit(start, exec::block_height(), proof, speech)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn speech(previous: u64) -> Speech {
        (1, 2, 3, 4, previous, 123, String::from("你好 🌱"))
    }
    #[test]
    fn proof_has_exact_route_payload_and_chain_time() {
        let mut h = PRESENCE;
        h[14] = 7;
        let mut data = h.to_vec();
        let receipt = Some((5u32, 1700000000000u64));
        receipt.encode_to(&mut data);
        assert_eq!(presence(&data), receipt);
        data[14] = 1;
        assert_eq!(presence(&data), None);
        data[14] = 7;
        data.push(9);
        assert_eq!(presence(&data), None);
        assert_eq!(presence(&[&h[..], &[0]].concat()), None);
    }
    #[test]
    fn interleaved_replies_expiry_and_cooldown() {
        let mut h = History::default();
        assert!(!h.allows(1, &speech(0)));
        assert!(!h.commit(5, 9, (4, 1), speech(0)));
        assert!(!h.commit(5, 9, (10, 1), speech(0)));
        assert!(!h.commit(5, 123, (6, 1), speech(0)));
        assert!(h.allows(5, &speech(0)));
        assert!(h.allows(6, &speech(0)));
        assert!(h.commit(5, 7, (6, 1700000000000), speech(0)));
        assert!(!h.commit(6, 15, (11, 2), speech(0)));
        assert!(!h.commit(10, 11, (10, 2), speech(1)));
        assert!(h.commit(11, 14, (11, 2), speech(1)));
        assert_eq!(h.rate(1), (2, 11));
        assert_eq!(
            h.page(3, 2)[0],
            (1, 3, 1, 2, 4, 6, 1700000000000, String::from("你好 🌱"))
        );
    }
    #[test]
    fn text_limit_and_bounded_history() {
        let mut h = History::default();
        let mut s = speech(0);
        for invalid in [
            "树".repeat(61),
            String::from("  "),
            String::from("A\nB"),
            String::from("A\u{202e}"),
        ] {
            s.6 = invalid;
            assert!(!h.allows(5, &s));
        }
        for i in 0..260u32 {
            let at = 5 + i * 5;
            let mut row = speech(i as u64);
            row.5 = at + 5;
            row.6 = "树".repeat(60);
            assert!(h.commit(at, at, (at, at as u64), row));
        }
        assert_eq!(h.page(3, 0).len(), 8);
        assert_eq!(h.page(3, 0)[0].0, 260);
        assert_eq!(h.page(3, 253)[0].0, 252);
        assert!(h.page(3, 5).is_empty());
        assert_eq!(h.lines.len(), 256);
        assert!(h.page(4, 0).is_empty());
    }

    #[test]
    fn global_window_evicts_the_oldest_plot_without_resetting_the_speaker() {
        let mut h = History::default();
        assert!(h.commit(5, 5, (5, 5000), speech(0)));
        for seq in 2..=256u64 {
            let at = 5 + seq as u32;
            let row = (seq, 1, 9, 0, 0, at + 1, "远方".into());
            assert!(h.commit(at, at, (at, at as u64 * 1000), row));
        }
        assert_eq!(h.page(3, 0)[0].0, 1);
        assert_eq!(h.page(9, 0).len(), 8);
        let other = (257, 1, 9, 0, 0, 263, "第257条".into());
        assert!(h.commit(262, 262, (262, 262000), other));
        assert!(h.page(3, 0).is_empty());
        assert_eq!(h.rate(1), (1, 5));
        let mut before = 0;
        let mut seen = Vec::new();
        loop {
            let page = h.page(9, before);
            let Some(last) = page.last() else { break };
            assert_eq!(page.len(), 8);
            before = last.0;
            seen.extend(page.iter().map(|line| line.0));
        }
        assert!(seen.into_iter().eq((2..=257).rev()));
        let mut moved = (1, 3, 10, 5, 0, 300, "换区".into());
        assert!(!h.commit(263, 263, (263, 263000), moved.clone()));
        moved.4 = 1;
        assert!(h.commit(263, 263, (263, 263000), moved.clone()));
        moved.1 = 4;
        moved.2 = 11;
        moved.3 = 6;
        moved.4 = 258;
        assert!(!h.commit(267, 267, (267, 267000), moved.clone()));
        assert!(h.commit(268, 268, (268, 268000), moved));
        assert_eq!(
            h.page(10, 0)[0],
            (258, 10, 1, 3, 5, 263, 263000, "换区".into())
        );
        assert_eq!(h.page(11, 0)[0].0, 259);
    }
}
