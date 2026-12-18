#![cfg_attr(target_arch = "wasm32", no_std)]
mod development;
mod exploration;
mod grid;
mod receipts;
mod resources;
#[cfg(test)]
mod tests;
mod title;
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use grid::*;
use receipts::*;
mod map;
use map::*;
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};

pub struct Genesis {
    state: cell::RefCell<Matrix>,
    developer: ActorId,
}
#[program]
impl Genesis {
    pub fn new(developer: ActorId) -> Self {
        assert_ne!(developer, ActorId::zero());
        let (seed, _) = exec::random(exec::program_id().into()).expect("genesis seed");
        Self {
            state: cell::RefCell::new(Matrix::create(seed)),
            developer,
        }
    }
    pub fn wilderness(&self) -> Wilderness<'_> {
        Wilderness(self)
    }
}
pub struct Wilderness<'a>(&'a Genesis);
fn pay(to: ActorId, value: u128) {
    if value > 0 {
        msg::send_bytes_with_gas(to, [], 0, value).expect("payment");
    }
}
fn schedule(round: u32) {
    let entry = Wilderness::METHODS
        .iter()
        .find(|m| m.name == "Settle")
        .unwrap()
        .entry_id;
    let mut payload =
        SailsMessageHeader::v1(Genesis::SERVICES[0].1.interface_id(), entry, 0).to_bytes();
    round.encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, 22_000_000_000, 0, WINDOW)
        .expect("schedule");
}
#[service]
impl Wilderness<'_> {
    #[export]
    pub fn config(&self) -> (u32, u64, Vec<Id>, u128, u128, u32, u32, u8, ActorId) {
        (
            SIDE,
            CAP,
            self.0.state.borrow().centers.clone(),
            FEE,
            PRICE,
            PRIORITY,
            WINDOW,
            MAX_BATCH as u8,
            self.0.developer,
        )
    }
    #[export]
    pub fn status(
        &self,
        who: ActorId,
    ) -> (
        u32,
        u32,
        u32,
        u64,
        u128,
        u64,
        Vec<Id>,
        Option<(u32, Vec<Id>, u128)>,
    ) {
        let s = self.0.state.borrow();
        (
            exec::block_height(),
            s.round,
            s.deadline,
            s.plots.len() as u64,
            s.burn,
            s.sales,
            s.pending.get(&who).cloned().unwrap_or_default(),
            s.last.get(&who).cloned(),
        )
    }
    #[export]
    pub fn page(
        &self,
        start: Id,
    ) -> Vec<(
        Id,
        ActorId,
        ActorId,
        bool,
        i8,
        u32,
        u32,
        u32,
        u32,
        bool,
        [u32; 2],
        u8,
    )> {
        let s = self.0.state.borrow();
        s.plots
            .range(start..)
            .take(256)
            .map(|(&id, p)| {
                (
                    id,
                    p.discoverer,
                    p.owner,
                    p.sale,
                    p.elevation,
                    p.wood,
                    p.ore,
                    p.until,
                    p.round,
                    p.prepared,
                    p.initial,
                    neighbors(id).enumerate().fold(0u8, |mask, (bit, n)| {
                        mask | ((s.grid.active(n) as u8) << bit)
                    }),
                )
            })
            .collect()
    }
    #[export]
    pub fn inventory(&self, who: ActorId) -> (u64, u64, u64) {
        let s = self.0.state.borrow();
        let [wood, ore] = s.inventory.get(&who).copied().unwrap_or_default();
        (s.harvests, wood, ore)
    }
    #[export]
    pub fn territory(&self) -> (u32, u64, u32, u64) {
        let s = self.0.state.borrow();
        (s.grid.side, s.grid.count(), s.grid.seed, s.prepared)
    }
    #[export]
    pub fn supply(&self) -> Vec<(u64, u64, u64, u64, u64)> {
        let s = self.0.state.borrow();
        [
            (WOOD, s.wood, s.extracted[0], s.prepared * 2),
            (ORE, s.ore, s.extracted[1], s.prepared),
        ]
        .into_iter()
        .map(|(total, pool, mined, spent)| {
            (total, pool, total - pool - mined, mined - spent, spent)
        })
        .collect()
    }
    #[export]
    pub fn receipt(&self, who: ActorId, nonce: u128) -> Option<(u8, u8, u32, Vec<Id>, u128, u128)> {
        self.0.state.borrow().receipts.get(&(who, nonce)).cloned()
    }
    #[export]
    pub fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.0.state.borrow().evidence.get(&round).copied()
    }
    #[export]
    pub fn harvest(
        &mut self,
        nonce: u128,
        id: Id,
        kind: u8,
        remaining: u32,
        n: u32,
    ) -> CommandReply<bool> {
        execute(self.0, nonce, 3, vec![id], 0, |s, who, _| {
            s.harvest(who, id, kind, remaining, n)
        })
    }
    #[export]
    pub fn prepare_land(&mut self, nonce: u128, id: Id) -> CommandReply<bool> {
        execute(self.0, nonce, 4, vec![id], 0, |s, who, _| {
            s.prepare(who, id)
        })
    }
    #[export]
    pub fn register(&mut self, nonce: u128, round: u32, ids: Vec<Id>) -> CommandReply<bool> {
        execute(self.0, nonce, 1, ids, FEE, |s, who, ids| {
            let now = exec::block_height();
            let accepted = s.accept(who, round, now, ids.to_vec());
            if accepted.len() != ids.len() {
                return false;
            }
            if s.pending.is_empty() {
                schedule(round);
                s.deadline = now + WINDOW;
            }
            s.pending.insert(who, accepted);
            s.registrations.insert(who, nonce);
            true
        })
    }
    #[export]
    pub fn settle(&mut self, round: u32) {
        assert_eq!(msg::source(), exec::program_id());
        assert_eq!(msg::value(), 0);
        let mut s = self.0.state.borrow_mut();
        let now = exec::block_height();
        if s.round != round || s.deadline == 0 || now < s.deadline {
            return;
        }
        let mut subject = [0; 32];
        subject[..4].copy_from_slice(&round.to_le_bytes());
        let (seed, h) = exec::random(subject).expect("round seed");
        let (_, refunds) = s.settle(seed, h, now);
        for (who, value) in refunds {
            pay(who, value)
        }
    }
    #[export]
    pub fn expire(&mut self, nonce: u128, round: u32) -> CommandReply<bool> {
        execute(self.0, nonce, 5, vec![], 0, |s, _, _| {
            if s.round != round || s.deadline == 0 || exec::block_height() < s.deadline + WINDOW {
                return false;
            }
            for (who, ids) in mem::take(&mut s.pending) {
                pay(who, FEE * ids.len() as u128);
                s.resolve(who, &ids, 0, true);
                s.last.insert(who, (round, ids, 0));
            }
            s.round += 1;
            s.deadline = 0;
            true
        })
    }
    #[export]
    pub fn buy(&mut self, nonce: u128, ids: Vec<Id>) -> CommandReply<bool> {
        execute(self.0, nonce, 2, ids, PRICE, |s, who, ids| {
            s.buy(who, ids, exec::block_height())
        })
    }
}

fn execute(
    world: &Genesis,
    nonce: u128,
    action: u8,
    ids: Vec<Id>,
    unit: u128,
    apply: impl FnOnce(&mut Matrix, ActorId, &[Id]) -> bool,
) -> CommandReply<bool> {
    let who = msg::source();
    let mut s = world.state.borrow_mut();
    let value = msg::value();
    let round = s.round;
    if nonce == 0
        || s.receipts.contains_key(&(who, nonce))
        || ids.len() > MAX_BATCH
        || (ids.is_empty() && action != 5)
    {
        return CommandReply::new(false).with_value(value);
    }
    let ok = value == unit * ids.len() as u128 && apply(&mut s, who, &ids);
    if ok && action == 2 {
        pay(world.developer, value / 2);
    }
    let status = if !ok {
        0
    } else if action == 1 {
        1
    } else {
        2
    };
    let refund = if ok { 0 } else { value };
    s.receipts.insert(
        (who, nonce),
        (
            action,
            status,
            round,
            ids,
            if status == 2 { value } else { 0 },
            refund,
        ),
    );
    CommandReply::new(ok).with_value(refund)
}
