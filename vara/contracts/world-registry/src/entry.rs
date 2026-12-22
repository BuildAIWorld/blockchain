#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../calls.rs"]
mod calls;
#[path = "../../manifest.rs"]
pub mod manifest;
#[path = "permissions.rs"]
mod permissions;
pub use permissions::Admission;
include!("directory.rs");
