#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../shared/manifest.rs"]
pub mod manifest;
use manifest::{Binding, GOVERNANCE, Hash, LAND, RESIDENT, ROOT, Registration, Spec, TREASURY, WORLD};
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};

pub const PENDING: u8 = 1;
pub const EXECUTED_FINANCE: u8 = 2;
pub const EXECUTED_AUTO: u8 = 3;
pub const CANCELLED: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Encode)]
#[codec(crate = scale_codec)]
pub struct BurnOrder {
    pub amount: u128,
    pub created_at: u32,
    pub execute_at: u32,
    pub closed_at: u32,
    pub status: u8,
}

pub struct Ledger {
    pub finance: ActorId,
    pub received: u128,
    pub deposited: u128,
    pub burn_locked: u128,
    pub burn_pending: u128,
    pub withdrawn: u128,
    pub burns: collections::BTreeMap<Hash, BurnOrder>,
}
impl Ledger {
    pub fn new(finance: ActorId) -> Self {
        Self {
            finance,
            received: 0,
            deposited: 0,
            burn_locked: 0,
            burn_pending: 0,
            withdrawn: 0,
            burns: Default::default(),
        }
    }
    pub fn available(&self) -> u128 {
        self.received
            .saturating_sub(self.burn_locked)
            .saturating_sub(self.burn_pending)
            .saturating_sub(self.withdrawn)
    }
    pub fn record_inflow(&mut self, amount: u128, external: bool) -> bool {
        if amount == 0 {
            return false;
        }
        let Some(next) = self.received.checked_add(amount) else {
            return false;
        };
        if external {
            let Some(dep) = self.deposited.checked_add(amount) else {
                return false;
            };
            self.deposited = dep;
        }
        self.received = next;
        true
    }
    pub fn schedule_burn(
        &mut self,
        proposal: Hash,
        amount: u128,
        delay: u32,
        now: u32,
    ) -> Option<u32> {
        if proposal == [0; 32]
            || amount == 0
            || amount > self.available()
            || self.burns.contains_key(&proposal)
        {
            return None;
        }
        let execute_at = now.checked_add(delay)?;
        self.burn_pending = self.burn_pending.checked_add(amount)?;
        self.burns.insert(
            proposal,
            BurnOrder {
                amount,
                created_at: now,
                execute_at,
                closed_at: 0,
                status: PENDING,
            },
        );
        Some(execute_at)
    }
    pub fn confirm_burn(&mut self, caller: ActorId, proposal: Hash, now: u32) -> bool {
        if caller != self.finance {
            return false;
        }
        let Some(order) = self.burns.get_mut(&proposal) else {
            return false;
        };
        if order.status != PENDING {
            return false;
        }
        self.burn_pending -= order.amount;
        self.burn_locked += order.amount;
        order.closed_at = now;
        order.status = EXECUTED_FINANCE;
        true
    }
    pub fn execute_burn(&mut self, proposal: Hash, now: u32) -> bool {
        let Some(order) = self.burns.get_mut(&proposal) else {
            return false;
        };
        if order.status != PENDING || now < order.execute_at {
            return false;
        }
        self.burn_pending -= order.amount;
        self.burn_locked += order.amount;
        order.closed_at = now;
        order.status = EXECUTED_AUTO;
        true
    }
    pub fn cancel_burn(&mut self, proposal: Hash, now: u32) -> bool {
        let Some(order) = self.burns.get_mut(&proposal) else {
            return false;
        };
        if order.status != PENDING || now >= order.execute_at {
            return false;
        }
        self.burn_pending -= order.amount;
        order.closed_at = now;
        order.status = CANCELLED;
        true
    }
    pub fn reserve_spend(&mut self, caller: ActorId, to: ActorId, amount: u128) -> bool {
        if caller != self.finance || to == ActorId::zero() || amount == 0 || amount > self.available()
        {
            return false;
        }
        let Some(next) = self.withdrawn.checked_add(amount) else {
            return false;
        };
        self.withdrawn = next;
        true
    }
    pub fn transfer_finance(&mut self, caller: ActorId, next: ActorId) -> bool {
        if caller != self.finance || next == ActorId::zero() || next == self.finance {
            return false;
        }
        self.finance = next;
        true
    }
}

pub struct Treasury {
    binding: Binding,
    ledger: cell::RefCell<Ledger>,
}
#[program]
impl Treasury {
    pub fn new(spec: Spec) -> Self {
        let binding = Binding::new(spec, TREASURY);
        // Under G1 single-wallet genesis, the founder initially holds finance
        // so one-vote approval + immediate finance sign-off can burn right away.
        let finance = spec.4.map(|(founder, _)| founder).unwrap_or(spec.3);
        Self {
            binding,
            ledger: cell::RefCell::new(Ledger::new(finance)),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn vault(&self) -> Vault<'_> {
        Vault(self)
    }
}

pub struct Vault<'a>(&'a Treasury);
impl Vault<'_> {
    fn is_governance(&self, who: ActorId) -> bool {
        let m = &self.0.binding.manifest;
        m.matches(GOVERNANCE, who) || m.matches(ROOT, who)
    }
    fn is_ledger(&self, who: ActorId) -> bool {
        let m = &self.0.binding.manifest;
        m.matches(WORLD, who) || m.matches(LAND, who) || m.matches(RESIDENT, who)
    }
}
#[service]
impl Vault<'_> {
    #[export]
    pub fn summary(&self) -> (ActorId, u128, u128, u128, u128, u128, u128, u128) {
        let l = self.0.ledger.borrow();
        // (finance, received, deposited, burn_locked, burn_pending, withdrawn, available, chain_burned)
        (
            l.finance,
            l.received,
            l.deposited,
            l.burn_locked,
            l.burn_pending,
            l.withdrawn,
            l.available(),
            0,
        )
    }
    #[export]
    pub fn burn_order(&self, proposal: Hash) -> Option<(u128, u32, u32, u32, u8)> {
        self.0
            .ledger
            .borrow()
            .burns
            .get(&proposal)
            .map(|o| (o.amount, o.created_at, o.execute_at, o.closed_at, o.status))
    }
    #[export]
    pub fn deposit(&mut self) -> bool {
        let value = msg::value();
        if !self.0.binding.active() || value == 0 {
            refund(value);
            return false;
        }
        let external = !self.is_ledger(msg::source());
        if !self.0.ledger.borrow_mut().record_inflow(value, external) {
            refund(value);
            return false;
        }
        true
    }
    #[export]
    pub fn schedule_burn(&mut self, proposal: Hash, amount: u128, delay: u32) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() || !self.is_governance(msg::source()) {
            return false;
        }
        let now = exec::block_height();
        let Some(_) = self
            .0
            .ledger
            .borrow_mut()
            .schedule_burn(proposal, amount, delay, now)
        else {
            return false;
        };
        if delay > 0 {
            let entry = Vault::METHODS
                .iter()
                .find(|m| m.name == "ExecuteBurn")
                .unwrap()
                .entry_id;
            let mut data = SailsMessageHeader::v1(Treasury::SERVICES[1].1.interface_id(), entry, 0)
                .to_bytes()
                .to_vec();
            proposal.encode_to(&mut data);
            let _ = msg::send_bytes_with_gas_delayed(
                exec::program_id(),
                data,
                10_000_000_000,
                0,
                delay,
            );
        }
        true
    }
    #[export]
    pub fn confirm_burn(&mut self, proposal: Hash) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() {
            return false;
        }
        self.0
            .ledger
            .borrow_mut()
            .confirm_burn(msg::source(), proposal, exec::block_height())
    }
    #[export]
    pub fn execute_burn(&mut self, proposal: Hash) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() {
            return false;
        }
        self.0
            .ledger
            .borrow_mut()
            .execute_burn(proposal, exec::block_height())
    }
    #[export]
    pub fn cancel_burn(&mut self, proposal: Hash) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() || !self.is_governance(msg::source()) {
            return false;
        }
        self.0
            .ledger
            .borrow_mut()
            .cancel_burn(proposal, exec::block_height())
    }
    #[export]
    pub fn spend(&mut self, to: ActorId, amount: u128) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() {
            return false;
        }
        let mut l = self.0.ledger.borrow_mut();
        if !l.reserve_spend(msg::source(), to, amount) {
            return false;
        }
        if msg::send_bytes_with_gas(to, [], 0, amount).is_err() {
            l.withdrawn -= amount;
            return false;
        }
        true
    }
    #[export]
    pub fn transfer_finance(&mut self, next: ActorId) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.0.binding.active() || self.0.binding.manifest.peers.contains(&next) {
            return false;
        }
        self.0
            .ledger
            .borrow_mut()
            .transfer_finance(msg::source(), next)
    }
}

fn refund(value: u128) {
    if value != 0 {
        msg::send_bytes_with_gas(msg::source(), [], 0, value).expect("refund");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hybrid_burn_supports_immediate_finance_auto_expiry_and_window_cancel() {
        let founder = ActorId::new([1; 32]);
        let multisig = ActorId::new([2; 32]);
        let mut l = Ledger::new(founder);
        assert!(l.record_inflow(1000, false));
        assert!(l.record_inflow(500, true));
        assert_eq!(l.available(), 1500);
        assert_eq!(l.deposited, 500);

        // 1. G1 founder approves burn and immediately signs as finance -> instant burn
        let p1 = [11; 32];
        assert_eq!(l.schedule_burn(p1, 400, 100, 10), Some(110));
        assert_eq!(l.available(), 1100);
        assert_eq!(l.burn_pending, 400);
        // Locked funds cannot be spent
        assert!(!l.reserve_spend(founder, multisig, 1101));
        assert!(l.confirm_burn(founder, p1, 10));
        assert_eq!(l.burn_locked, 400);
        assert_eq!(l.burn_pending, 0);
        assert_eq!(l.burns[&p1].status, EXECUTED_FINANCE);
        // Irreversible: cannot cancel or re-execute
        assert!(!l.cancel_burn(p1, 11));
        assert!(!l.execute_burn(p1, 200));

        // 2. Auto burn upon delay expiry without finance signature
        let p2 = [22; 32];
        assert_eq!(l.schedule_burn(p2, 300, 50, 20), Some(70));
        assert!(!l.execute_burn(p2, 69));
        assert!(l.execute_burn(p2, 70));
        assert_eq!(l.burn_locked, 700);
        assert_eq!(l.burns[&p2].status, EXECUTED_AUTO);

        // 3. Governance cancels within delay window -> unlocks funds
        let p3 = [33; 32];
        assert_eq!(l.schedule_burn(p3, 500, 50, 80), Some(130));
        assert_eq!(l.available(), 300);
        assert!(l.cancel_burn(p3, 129));
        assert_eq!(l.available(), 800);
        assert_eq!(l.burn_pending, 0);
        assert_eq!(l.burns[&p3].status, CANCELLED);

        // 4. Transfer finance to multisig: old founder loses sign-off right
        assert!(l.transfer_finance(founder, multisig));
        let p4 = [44; 32];
        assert_eq!(l.schedule_burn(p4, 200, 50, 140), Some(190));
        assert!(!l.confirm_burn(founder, p4, 141));
        assert!(l.confirm_burn(multisig, p4, 141));
        assert_eq!(l.burn_locked, 900);
    }
}
