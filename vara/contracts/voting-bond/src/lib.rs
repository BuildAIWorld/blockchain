#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../shared/manifest.rs"]
pub mod manifest;
use manifest::{Binding, Registration, Spec};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

// Genesis-configured voting stake. No admin, slash, delegation, voting or destination parameter.
pub struct VotingBond(
    Binding,
    cell::RefCell<collections::BTreeMap<ActorId, (u32, u32)>>,
);
#[program]
impl VotingBond {
    pub fn new(spec: Spec) -> Self {
        Self(Binding::new(spec, manifest::BOND), Default::default())
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.0)
    }
    pub fn stake(&self) -> Stake<'_> {
        Stake(self)
    }
}
pub struct Stake<'a>(&'a VotingBond);
#[service]
impl Stake<'_> {
    #[export]
    pub fn position(&self, who: ActorId) -> Option<(u32, u32)> {
        self.0.1.borrow().get(&who).copied()
    }
    #[export]
    pub fn terms(&self) -> (u32, u128) {
        self.0.0.manifest.bond_timing()
    }
    #[export]
    pub fn lock(&mut self) -> bool {
        let (hold, bond) = self.0.0.manifest.bond_timing();
        let now = exec::block_height();
        let Some(end) = now.checked_add(hold) else {
            return refund();
        };
        let who = msg::source();
        if !self.0.0.active() || msg::value() != bond || self.position(who).is_some() {
            return refund();
        }
        self.0.1.borrow_mut().insert(who, (now, end));
        true
    }
    #[export]
    pub fn withdraw(&mut self) -> bool {
        if msg::value() != 0 {
            return refund();
        }
        let (_, bond) = self.0.0.manifest.bond_timing();
        let who = msg::source();
        if !self
            .position(who)
            .is_some_and(|(_, end)| exec::block_height() >= end)
        {
            return false;
        }
        if msg::send_bytes_with_gas(who, [], 0, bond).is_err() {
            return false;
        }
        self.0.1.borrow_mut().remove(&who);
        true
    }
}
fn refund() -> bool {
    if msg::value() != 0 {
        msg::send_bytes_with_gas(msg::source(), [], 0, msg::value())
            .expect("return invalid deposit");
    }
    false
}
