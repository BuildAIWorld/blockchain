#![cfg_attr(target_arch = "wasm32", no_std)]
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};
#[path = "../../shared/identity_fee.rs"]
pub mod identity_fee;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
use identity_fee::MODEL_COUNT;
use manifest::{Binding, CATALOG, ROOT, Registration, Spec};
mod editions;
pub use editions::WorldCatalog;

pub struct Directory {
    binding: Binding,
    state: cell::RefCell<editions::Catalog>,
}
#[program]
impl Directory {
    pub fn new(spec: Spec) -> Self {
        let binding = Binding::new(spec, CATALOG);
        let mut state = editions::Catalog::default();
        assert!(state.authorize(10, 0, binding.manifest.peers[ROOT]));
        Self {
            binding,
            state: cell::RefCell::new(state),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn world_catalog(&self) -> WorldCatalog<'_> {
        WorldCatalog(self)
    }
}
