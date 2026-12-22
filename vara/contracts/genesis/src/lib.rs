#![cfg_attr(target_arch = "wasm32", no_std)]
mod assets;
mod inventory;
mod atlas;
pub use atlas::WorldAtlas;
mod trade;
pub use trade::Trade;
mod catalog;
mod identity;
pub use catalog::WorldCatalog;
pub use identity::ResidentIdentity;
#[path = "../../binding.rs"]
mod binding;
mod development;
mod exploration;
mod funds;
mod grid;
#[path = "../../identity_fee.rs"]
mod identity_fee;
use identity_fee::{IDENTITY_FEE, MODEL_COUNT, RULE_VERSION};
mod frontier;
mod lifecycle;
mod mobility;
#[cfg(all(test, not(feature = "rehearsal")))]
mod travel_tests;
pub use frontier::WorldExploration;
pub use mobility::WorldMobility;
mod protocol;
mod receipts;
mod residents;
mod rules;
mod security;
mod transfers;
type TokenId = u64;
#[cfg(test)]
mod asset_tests;
mod climate;
mod resources;
#[cfg(test)]
mod safety_tests;
#[path = "../../solar.rs"]
mod solar;
mod terrain;
pub use climate::WorldClimate;
#[cfg(test)]
mod tests;
pub use terrain::WorldSurface;
mod title;
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use grid::*;
use receipts::*;
mod map;
use map::*;
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};

pub struct Genesis {
    origin: (u32, [u8; 32], u32),
    binding: binding::Binding,
    world: ([u8; 32], ActorId),
    codes: [[u8; 32]; 2],
    birth: ActorId,
    state: cell::RefCell<Matrix>,
    developer: ActorId,
}
// Sails derives its dispatch table before method-level cfg is evaluated.
// Select the service list before the attribute expands. The first five
// routes stay identical in the smaller v20 rehearsal builds.
macro_rules! genesis_program {
    ($version:literal $(, $climate:ident)? $(; $social:ident)?) => {
        const DEPLOYMENT: u16 = $version;
        #[program]
        impl Genesis {
            pub fn new(
                developer: ActorId,
                birth: ActorId,
                network: [u8; 32],
                codes: [[u8; 32]; 2],
                authorities: (ActorId, ActorId),
                root: ActorId,
                attest: [u8; 16],
            ) -> Self {
                assert!(network != [0; 32]);
                assert!(birth != ActorId::zero());
                assert!(developer != ActorId::zero());
                let (seed, source) = exec::random(exec::program_id().into()).expect("genesis seed");
                assert!(codes.iter().all(|code| *code != [0; 32]) && codes[0] != codes[1]);
                let (emergency, governance) = authorities;
                if !cfg!(feature = "rehearsal") {
                    assert!(authorities == Default::default());
                }
                for role in [emergency, governance] {
                    assert!(![developer, birth, exec::program_id()].contains(&role));
                }
                assert!(emergency == ActorId::zero() || emergency != governance);
                let mut state = Matrix::create(seed);
                if !cfg!(feature = "rehearsal") {
                    // Only the pinned registry can relay precommitted editions.
                    assert!(state.catalog.authorize(10, 0, root));
                }
                state.lifecycle.emergency = emergency;
                state.lifecycle.governance = governance;
                Self {
                    origin:(exec::block_height(),seed,source),
                    binding: binding::Binding::new(root, attest),
                    world: (network, exec::program_id()),
                    codes,
                    state: cell::RefCell::new(state),
                    developer,
                    birth,
                }
            }
            pub fn wilderness(&self) -> Wilderness<'_> {
                Wilderness(self)
            }
            pub fn world_catalog(&self) -> WorldCatalog<'_> {
                WorldCatalog(self)
            }
            pub fn resident_identity(&self) -> ResidentIdentity<'_> {
                ResidentIdentity(self)
            }
            pub fn world_surface(&self) -> WorldSurface<'_> {
                WorldSurface(self)
            }
            pub fn trade(&self) -> Trade<'_> {
                Trade(self)
            }
            $(
                pub fn world_climate(&self) -> $climate<'_> {
                    $climate(self)
                }
                pub fn world_mobility(&self) -> WorldMobility<'_> {
                    WorldMobility(self)
                }
                pub fn world_exploration(&self) -> WorldExploration<'_> {
                    WorldExploration(self)
                }
                pub fn world_atlas(&self) -> WorldAtlas<'_> { WorldAtlas(self) }
            )? $(pub fn neighborhood(&self) -> $social<'_> { $social(self) })?
        }
    };
}
#[cfg(feature = "rehearsal")]
genesis_program! { 20 }
#[cfg(not(any(feature = "rehearsal", feature = "social")))]
genesis_program! { 23, WorldClimate }
pub struct Wilderness<'a>(&'a Genesis);
// Keep all non-payable routes behind the same check, including stale scopes.
#[inline(never)]
fn require_zero_value() {
    assert!(msg::value() == 0);
}
fn pay(to: ActorId, value: u128) {
    if value > 0 {
        msg::send_bytes_with_gas(to, [], 0, value).expect("payment");
    }
}
fn header(method: &str) -> [u8; 16] {
    let entry = Wilderness::METHODS
        .iter()
        .find(|m| m.name == method)
        .unwrap()
        .entry_id;
    SailsMessageHeader::v1(Genesis::SERVICES[0].1.interface_id(), entry, 0)
        .to_bytes()
        .try_into()
        .expect("header")
}
fn schedule(method: &str, args: impl Encode, gas: u64, delay: u32) {
    let mut payload = header(method).to_vec();
    args.encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, gas, 0, delay).expect("schedule");
}
mod land_actions;
mod payment_actions;
mod protocol_actions;
mod resident_actions;
mod world_actions;
mod wilderness;
mod execution;
use execution::execute;

#[cfg(feature = "social")]
mod social;
#[cfg(feature = "social")]
pub use social::Neighborhood;
#[cfg(all(feature = "social", not(feature = "rehearsal")))]
genesis_program! { 23, WorldClimate; Neighborhood }
