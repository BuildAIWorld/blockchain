#![cfg_attr(target_arch = "wasm32", no_std)]
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};

// Immutable signing endpoint. The world commits the record and grants access in
// the same message that checks terrain. No dangling reservations or reply locks.
mod application;
#[path = "../../binding.rs"]
mod binding;
#[path = "../../../shared/identity_fee.rs"]
mod identity_fee;
use identity_fee::{IDENTITY_FEE as FEE, MODEL_COUNT, RULE_VERSION};
pub struct Birth {
    binding: binding::Binding,
    world: ActorId,
    entry: [u8; 16],
}
#[program]
impl Birth {
    pub fn new(world: ActorId, entry: [u8; 16], root: ActorId, attest: [u8; 16]) -> Self {
        assert_ne!(world, ActorId::zero());
        Self {
            world,
            entry,
            binding: binding::Binding::new(root, attest),
        }
    }
    pub fn registry(&self) -> Registry<'_> {
        Registry(self)
    }
    pub fn selection(&self) -> Selection<'_> {
        Selection(self)
    }
}
pub struct Registry<'a>(&'a Birth);
#[service]
impl Registry<'_> {
    #[export]
    pub fn registration(&self) -> (ActorId, u32, u32, u32) {
        self.0.binding.status()
    }
    #[export]
    pub fn request_binding(&mut self) -> bool {
        let method = Registry::METHODS
            .iter()
            .find(|m| m.name == "Grant")
            .unwrap();
        let callback: [u8; 16] =
            SailsMessageHeader::v1(Birth::SERVICES[0].1.interface_id(), method.entry_id, 0)
                .to_bytes()
                .try_into()
                .expect("header");
        self.0
            .binding
            .attest((self.0.world, self.0.entry, callback))
    }
    #[export]
    pub fn grant(&mut self, partition: u32, generation: u32, start: u32) -> bool {
        assert_eq!(msg::value(), 0);
        self.0.binding.accept(
            msg::source(),
            (partition, generation),
            start,
            exec::block_height(),
        )
    }
    #[export]
    pub fn binding(&self) -> (ActorId, [u8; 16], u32) {
        (self.0.world, self.0.entry, MODEL_COUNT)
    }
    #[export]
    pub fn born(
        &mut self,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        rules: u32,
        valid_before: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        self.0.forward(
            nonce,
            tile,
            name,
            model,
            gender,
            rules,
            valid_before,
            scope,
            None,
        )
    }
}

// Frozen WorldCatalog v1 route. The build compares this pin with the ledger metadata.
const ENROLL_EDITION: [u8; 16] = [
    0x47, 0x4d, 0x1, 0x10, 0x61, 0x41, 0xa8, 0xab, 0x75, 0x99, 0x42, 0x4b, 0x4, 0x0, 0x0, 0x0,
];
pub struct Selection<'a>(&'a Birth);
#[service]
impl Selection<'_> {
    #[export]
    pub fn edition_binding(&self) -> (ActorId, [u8; 16]) {
        (self.0.world, ENROLL_EDITION)
    }
    #[export]
    pub fn born_edition(
        &mut self,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        rules: u32,
        valid_before: u32,
        scope: (u32, u32),
        revision: u32,
        digest: [u8; 32],
    ) -> CommandReply<bool> {
        self.0.forward(
            nonce,
            tile,
            name,
            model,
            gender,
            rules,
            valid_before,
            scope,
            Some((revision, digest)),
        )
    }
}
