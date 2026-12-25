use crate::*;
use blake2::{Blake2s256, Digest};
use identity_fee::{IDENTITY_FEE, RULE_VERSION};
use lifecycle::Hash;
pub const FEE: u128 = 10_000_000_000;
pub const PRICE: u128 = 1_000_000_000_000;
pub const TRAVEL_BASE: u128 = 100_000_000;
pub const PRIORITY: u32 = 200;
pub const WINDOW: u32 = 8;
pub const SPEECH_COOLDOWN: u32 = 5;
pub const SPEECH_PROOF_TTL: u32 = 120;
pub const BPS_DENOM: u16 = 10_000;
pub const MAX_PRICE: u128 = 1_000_000 * PRICE;

// Governable L2 economic schedule: all public fees, instant-burn vs treasury splits
// (0..=10000 bps), and business windows. History is append-only.
// Prices:  (explore, buy, birth, transfer, travel_base)
// Burns:   (explore_bps, buy_bps, birth_bps, transfer_bps, travel_bps)
// Windows: (priority, window, ttl, speech_cooldown, speech_proof_ttl)
pub type Prices = (u128, u128, u128, u128, u128);
pub type Burns = (u16, u16, u16, u16, u16);
pub type Windows = (u32, u32, u32, u32, u32);

pub fn split(amount: u128, burn_bps: u16) -> (u128, u128) {
    let burn = amount.saturating_mul(u128::from(burn_bps)) / u128::from(BPS_DENOM);
    (burn, amount - burn)
}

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
    pub travel: u128,
    pub explore_burn_bps: u16,
    pub buy_burn_bps: u16,
    pub birth_burn_bps: u16,
    pub transfer_burn_bps: u16,
    pub travel_burn_bps: u16,
    pub priority: u32,
    pub window: u32,
    pub ttl: u32,
    pub speech_cooldown: u32,
    pub speech_proof_ttl: u32,
}
impl Version {
    pub fn prices(self) -> Prices {
        (
            self.explore,
            self.buy,
            self.birth,
            self.transfer,
            self.travel,
        )
    }
    pub fn burns(self) -> Burns {
        (
            self.explore_burn_bps,
            self.buy_burn_bps,
            self.birth_burn_bps,
            self.transfer_burn_bps,
            self.travel_burn_bps,
        )
    }
    pub fn windows(self) -> Windows {
        (
            self.priority,
            self.window,
            self.ttl,
            self.speech_cooldown,
            self.speech_proof_ttl,
        )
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
            travel: TRAVEL_BASE,
            explore_burn_bps: BPS_DENOM,
            buy_burn_bps: 5_000,
            birth_burn_bps: 5_000,
            transfer_burn_bps: 5_000,
            travel_burn_bps: BPS_DENOM,
            priority: PRIORITY,
            window: WINDOW,
            ttl: 600,
            speech_cooldown: SPEECH_COOLDOWN,
            speech_proof_ttl: SPEECH_PROOF_TTL,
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
impl State {
    pub fn schedule_rules(
        &mut self,
        world: (Hash, ActorId),
        caller: ActorId,
        now: u32,
        proposal: Hash,
        parent: u32,
        start: u32,
        prices: Prices,
        burns: Burns,
        windows: Windows,
    ) -> bool {
        let current = self.rules.at(now);
        let Some(id) = parent.checked_add(1) else {
            return false;
        };
        let (explore, buy, birth, transfer, travel) = prices;
        let (explore_burn_bps, buy_burn_bps, birth_burn_bps, transfer_burn_bps, travel_burn_bps) =
            burns;
        let (priority, window, ttl, speech_cooldown, speech_proof_ttl) = windows;
        if caller == ActorId::zero()
            || caller != self.lifecycle.governance
            || self.lifecycle.phase(now) != 0
            || proposal == [0; 32]
            || self.lifecycle.proposals.contains_key(&proposal)
            || parent != current.id
            || self.rules.pending(now).is_some()
            || start.saturating_sub(now) < self.lifecycle.notice_blocks
            || start < self.settle_by()
            || start.checked_add(ttl).is_none()
            || (prices == current.prices()
                && burns == current.burns()
                && windows == current.windows())
            || [explore, buy, birth, transfer, travel]
                .iter()
                .any(|&n| n > MAX_PRICE)
            || travel % 10 != 0
            || [
                explore_burn_bps,
                buy_burn_bps,
                birth_burn_bps,
                transfer_burn_bps,
                travel_burn_bps,
            ]
            .iter()
            .any(|&bps| bps > BPS_DENOM)
            || [priority, window, ttl, speech_cooldown, speech_proof_ttl]
                .iter()
                .any(|&w| w == 0)
        {
            return false;
        }
        let digest = Blake2s256::digest(
            (
                b"vara-world-rules-v2",
                world,
                proposal,
                parent,
                start,
                prices,
                burns,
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
            travel,
            explore_burn_bps,
            buy_burn_bps,
            birth_burn_bps,
            transfer_burn_bps,
            travel_burn_bps,
            priority,
            window,
            ttl,
            speech_cooldown,
            speech_proof_ttl,
        });
        true
    }
}
