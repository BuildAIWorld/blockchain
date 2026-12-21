use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
use world_extension::{Assets, Extension};

fn header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("{name} 0x{}", sails_rs::hex::encode(bytes));
}
fn main() {
    header("New", InterfaceId::zero(), 0);
    let id = Extension::SERVICES[0].1.interface_id();
    for method in Assets::METHODS {
        header(method.name, id, method.entry_id);
    }
}
