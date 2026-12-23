#![cfg_attr(target_arch = "wasm32", no_std)]
// Only the isolated test profile exports the protocol exercise.
#[cfg(any(test, feature = "rehearsal"))]
pub mod decision;
#[cfg(test)]
#[path = "../../world/src/delivery.rs"]
mod delivery;
#[path = "../../shared/obligation.rs"]
pub mod obligation;
#[cfg(any(test, feature = "rehearsal"))]
#[path = "../../shared/permits.rs"]
pub mod permits;
#[cfg(feature = "rehearsal")]
pub mod rehearsal;
#[cfg(test)]
mod tests;
#[cfg(not(feature="rehearsal"))]
include!("program.rs");
