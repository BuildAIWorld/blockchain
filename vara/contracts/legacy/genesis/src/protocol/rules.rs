use crate::*;
use lifecycle::{Hash, NOTICE};

// DEV schedule. The only mutable parameters are native-unit prices and block counts.
// History is append-only. At most one future change can exist at any time.
pub type Prices = (u128, u128, u128, u128);
pub type Windows = (u32, u32, u32);
#[derive(Clone, Copy, Encode)]
#[codec(crate = scale_codec)]
pub struct Version {
    pub id: u32,
    pub start: u32,
    pub proposal: Hash,
    pub digest: Hash,
    pub explore: u128,
    pub buy: u128,
    pub birth: u128,
    pub transfer: u128,
    pub priority: u32,
    pub window: u32,
    pub ttl: u32,
}
impl Version {
    pub fn prices(self) -> Prices {
        (self.explore, self.buy, self.birth, self.transfer)
    }
    pub fn windows(self) -> Windows {
        (self.priority, self.window, self.ttl)
    }
}
#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Ledger(Vec<Version>);
impl Default for Ledger {
    fn default() -> Self {
        Self(vec![Version {
            id: RULE_VERSION,
            start: 0,
            proposal: [0; 32],
            digest: [0; 32],
            explore: FEE,
            buy: PRICE,
            birth: IDENTITY_FEE,
            transfer: IDENTITY_FEE,
            priority: PRIORITY,
            window: WINDOW,
            ttl: transfers::TTL,
        }])
    }
}
impl Ledger {
    pub fn at(&self, now: u32) -> Version {
        self.0[self.0.partition_point(|r| r.start <= now) - 1]
    }
    pub fn get(&self, id: u32) -> Option<Version> {
        self.0.get(id.checked_sub(1)? as usize).copied()
    }
    pub fn pending(&self, now: u32) -> Option<u32> {
        self.0.last().map(|r| r.start).filter(|&start| start > now)
    }
}
impl Matrix {
    pub fn schedule_rules(
        &mut self,
        world: (Hash, ActorId),
        caller: ActorId,
        now: u32,
        proposal: Hash,
        parent: u32,
        start: u32,
        prices: Prices,
        windows: Windows,
    ) -> bool {
        let current = self.rules.at(now);
        let Some(id) = parent.checked_add(1) else {
            return false;
        };
        let (explore, buy, birth, transfer) = prices;
        let (priority, window, ttl) = windows;
        if caller == ActorId::zero()
            || caller != self.lifecycle.governance
            || self.lifecycle.phase(now) != 0
            || proposal == [0; 32]
            || self.lifecycle.proposals.contains_key(&proposal)
            || parent != current.id
            || self.rules.pending(now).is_some()
            || start.saturating_sub(now) < NOTICE
            || start < self.deadline
            || start.checked_add(ttl).is_none()
            || (prices == current.prices() && windows == current.windows())
            || !(FEE..=5 * FEE).contains(&explore)
            || explore % FEE != 0
            || [buy, birth, transfer]
                .iter()
                .any(|n| !(PRICE / 10..=10 * PRICE).contains(n) || n % FEE != 0)
            || !(50..=1000).contains(&priority)
            || !(4..=32).contains(&window)
            || !(600..=2400).contains(&ttl)
        {
            return false;
        }
        let digest = Blake2s256::digest(
            (
                b"vara-world-rules-v1",
                world,
                proposal,
                parent,
                start,
                prices,
                windows,
            )
                .encode(),
        )
        .into();
        self.lifecycle.proposals.insert(proposal, ());
        self.rules.0.push(Version {
            id,
            start,
            proposal,
            digest,
            explore,
            buy,
            birth,
            transfer,
            priority,
            window,
            ttl,
        });
        true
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
    pub fn sale_mask(&self, ids: &[Id], now: u32) -> u8 {
        ids.iter().enumerate().fold(0, |bits, (i, id)| {
            bits | ((self.plots.get(id).is_some_and(|p| now < p.until) as u8) << i)
        })
    }
}
