#![cfg_attr(target_arch = "wasm32", no_std)]
use blake2::{Blake2s256, Digest};
use sails_rs::{gstd::exec, prelude::*};
mod climate;
#[path = "../../shared/coordinates.rs"]
mod coordinates;
#[path = "../../shared/field.rs"]
mod field;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
mod sky;
#[path = "../../shared/solar.rs"]
mod solar;
pub use climate::WorldClimate;
use coordinates::coords;
use manifest::{Binding, ENVIRONMENT, Registration, Spec};
pub use sky::WorldSky;

pub struct Environment {
    binding: Binding,
}
#[program]
impl Environment {
    pub fn new(spec: Spec) -> Self {
        Self {
            binding: Binding::new(spec, ENVIRONMENT),
        }
    }
    pub fn registration(&self) -> Registration<'_> {
        Registration(&self.binding)
    }
    pub fn world_sky(&self) -> WorldSky<'_> {
        WorldSky(self)
    }
    pub fn world_climate(&self) -> WorldClimate<'_> {
        WorldClimate(self)
    }
}
