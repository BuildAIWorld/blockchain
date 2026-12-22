use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
use world_resident::rehearsal::{Decisions, Sender};

fn print_header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("  {name}: '0x{}',", sails_rs::hex::encode(bytes));
}

fn main() {
    println!("// Generated from the Sails contract by cargo run --example headers");
    println!("export const residentHeaders = {{");
    print_header("New", InterfaceId::zero(), 0);
    let id = Sender::SERVICES[0].1.interface_id();
    for method in Decisions::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
}
