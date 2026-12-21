#![cfg_attr(target_arch = "wasm32", no_std)]

use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
mod approval;
mod ledger;
pub use approval::*;
pub use ledger::*;
type Hash32 = [u8; 32];

pub struct Extension(cell::RefCell<Ledger>);

#[program]
impl Extension {
    pub fn new(
        network: Hash32,
        partition: u32,
        authorities: [ActorId; 2],
        owners: [ActorId; 2],
    ) -> Self {
        assert_eq!(msg::value(), 0);
        let scope = Scope {
            network,
            origin: exec::program_id(),
            partition,
            authorities,
            versions: [1, 1],
        };
        Self(cell::RefCell::new(Ledger::new(scope, owners)))
    }
    pub fn assets(&self) -> Assets<'_> {
        Assets(&self.0)
    }
}
pub struct Assets<'a>(&'a cell::RefCell<Ledger>);
fn sender() -> ActorId {
    assert_eq!(msg::value(), 0);
    msg::source()
}

#[service]
impl Assets<'_> {
    #[export]
    pub fn approve(&mut self, role: Role, p: Proposal) -> bool {
        self.0
            .borrow_mut()
            .approve(sender(), role, p, exec::block_height())
    }
    #[export]
    pub fn reserve(&mut self, r: Request) -> bool {
        self.0
            .borrow_mut()
            .reserve(sender(), r, exec::block_height())
            .is_some()
    }
    #[export]
    pub fn settle(&mut self, key: Key) -> Option<ResultOfOrder> {
        self.0
            .borrow_mut()
            .settle(sender(), key, exec::block_height())
    }
    #[export]
    pub fn release(&mut self, key: Key) -> bool {
        self.0
            .borrow_mut()
            .release(sender(), key, exec::block_height())
            .is_some()
    }
    #[export]
    pub fn rotate(&mut self, h: Holder, v: u64, to: ActorId) -> bool {
        self.0.borrow_mut().rotate(sender(), h, v, to).is_some()
    }
    #[export]
    pub fn transfer(&mut self, h: Holder, v: u64, id: ItemId, rev: u64, to: Holder) -> bool {
        self.0
            .borrow_mut()
            .transfer(sender(), h, v, id, rev, to)
            .is_some()
    }
    #[export]
    pub fn retire(&mut self, h: Holder, v: u64, id: ItemId, rev: u64) -> bool {
        self.0
            .borrow_mut()
            .retire(sender(), h, v, id, rev, exec::block_height())
            .is_some()
    }
    #[export]
    pub fn scope(&self) -> Scope {
        self.0.borrow().scope
    }
    #[export]
    pub fn digest(&self, p: Proposal) -> Hash32 {
        self.0.borrow().digest(p)
    }
    #[export]
    pub fn decision(&self, id: u64) -> Option<Decision> {
        self.0.borrow().decisions.get(&id).copied()
    }
    #[export]
    pub fn permit(&self, id: u64) -> Option<Grant> {
        self.0.borrow().grants.get(&id).copied()
    }
    #[export]
    pub fn definition(&self, k: Kind) -> Option<Entry> {
        self.0.borrow().catalog.get(&k).copied()
    }
    #[export]
    pub fn control(&self, h: Holder) -> Option<Control> {
        self.0.borrow().controls.get(&h).copied()
    }
    #[export]
    pub fn balance(&self, h: Holder, n: u32) -> Balance {
        self.0.borrow().balance(h, n)
    }
    #[export]
    pub fn item(&self, id: ItemId) -> Option<Item> {
        self.0.borrow().items.get(&id).copied()
    }
    #[export]
    pub fn order(&self, key: Key) -> Option<Order> {
        self.0.borrow().orders.get(&key).copied()
    }
}
#[cfg(test)]
mod tests;
