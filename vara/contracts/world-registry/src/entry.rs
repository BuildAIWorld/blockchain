#![cfg_attr(target_arch = "wasm32", no_std)]
#[path = "../../manifest.rs"]
pub mod manifest;
include!("directory.rs");
