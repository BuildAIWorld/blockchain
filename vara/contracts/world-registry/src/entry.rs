#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../shared/calls.rs"]
mod calls;
#[path = "../../shared/manifest.rs"]
pub mod manifest;
#[path = "permissions.rs"]
mod permissions;
pub use permissions::Admission;
include!("directory.rs");
