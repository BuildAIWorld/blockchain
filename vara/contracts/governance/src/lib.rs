#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../shared/calls.rs"]
mod calls;
mod charter;
#[path = "../../shared/limits.rs"]
mod limits;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
use blake2::{Blake2b, Digest, digest::typenum::U32};
pub use charter::{Governance, Offices, Review};
use manifest::{
    BOND, Binding, Hash, Header, LAND, MESSAGE, RESIDENT, ROOT, Registration, Spec, TREASURY,
    WORKSHOP, address,
};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

pub struct Council {
    binding: Binding,
    polity: cell::RefCell<charter::Polity>,
}
#[program]
impl Council {
    pub fn new(spec: Spec) -> Self {
        let binding = Binding::new(spec, manifest::GOVERNANCE);
        let m = &binding.manifest;
        let (founder, committee) = spec.4.unwrap();
        let polity = charter::Polity::new(
            founder,
            committee,
            m.peers[BOND],
            m.peers[WORKSHOP],
            spec.2[WORKSHOP],
            m.salt,
            m.gov_timing(),
        );
        Self {
            binding,
            polity: cell::RefCell::new(polity),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn governance(&self) -> Governance<'_> {
        Governance(self)
    }
    pub fn review(&self) -> Review<'_> {
        Review(self)
    }
    pub fn offices(&self) -> Offices<'_> {
        Offices(self)
    }
}
impl Council {
    fn clean(&self) -> u32 {
        assert_eq!(msg::value(), 0);
        assert!(self.binding.active());
        exec::block_height()
    }
    fn reserved(&self, who: ActorId) -> bool {
        let m = &self.binding.manifest;
        who != ActorId::zero() && (who == m.spec.3 || m.peers.contains(&who))
    }
}
