use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
use world_map::rehearsal::{Inbox, Receiver};

fn print_header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("  {name}: '0x{}',", sails_rs::hex::encode(bytes));
}

fn main() {
    println!("// Generated from the Sails contract by cargo run --example headers");
    println!("export const worldHeaders = {{");
    print_header("New", InterfaceId::zero(), 0);
    let id = Receiver::SERVICES[0].1.interface_id();
    for method in Inbox::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
}
