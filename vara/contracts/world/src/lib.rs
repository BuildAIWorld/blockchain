#![cfg_attr(target_arch = "wasm32", no_std)]
// Only the isolated test profile exports the protocol exercise.
#[cfg(feature = "rehearsal")]
pub mod delivery;
#[cfg(feature = "rehearsal")]
#[path = "../../obligation.rs"]
pub mod obligation;
#[cfg(feature = "rehearsal")]
#[path = "../../permits.rs"]
pub mod permits;
#[cfg(feature = "rehearsal")]
pub mod rehearsal;
#[cfg(not(feature = "rehearsal"))]
include!("program.rs");
