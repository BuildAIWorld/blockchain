#![cfg_attr(target_arch = "wasm32", no_std)]

// The package library and the dedicated release target share one registry.
// entry.rs also needs no_std when compiled directly as the release crate.
#[cfg_attr(target_arch = "wasm32", allow(unused_attributes))]
mod entry;
pub use entry::*;
