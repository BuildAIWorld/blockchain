use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
use world_workshop::{Craft, Production, Succession, Workshop};

fn print_header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("  {name}: '0x{}',", sails_rs::hex::encode(bytes));
}

fn main() {
    println!("// Generated from the Sails contract by cargo run --example headers");
    println!("export const workshopHeaders = {{");
    print_header("New", InterfaceId::zero(), 0);
    let id = Workshop::SERVICES[0].1.interface_id();
    for method in Craft::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
    println!("export const productionHeaders = {{");
    let id = Workshop::SERVICES[1].1.interface_id();
    for method in Production::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const successionHeaders = {{");
    let id = Workshop::SERVICES[2].1.interface_id();
    for method in Succession::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
}
