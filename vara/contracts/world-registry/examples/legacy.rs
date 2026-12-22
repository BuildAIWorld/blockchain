use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
// Historical metadata only. The deployed library contains no charter.
#[allow(dead_code)]
#[path = "../src/legacy.rs"]
mod legacy;
use legacy::{
    Admission, Directory, Governance, Offices, Review, WorldGrid, WorldRegistry, WorldSky,
};

fn print_header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("  {name}: '0x{}',", sails_rs::hex::encode(bytes));
}

fn main() {
    println!("// Generated from the Sails contract by cargo run --example headers");
    println!("export const worldRegistryHeaders = {{");
    print_header("New", InterfaceId::zero(), 0);
    let id = WorldRegistry::SERVICES[0].1.interface_id();
    for method in Directory::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const skyHeaders = {{");
    let id = WorldRegistry::SERVICES[1].1.interface_id();
    for method in WorldSky::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const gridHeaders = {{");
    let id = WorldRegistry::SERVICES[2].1.interface_id();
    for method in WorldGrid::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
    println!("export const admissionHeaders = {{");
    let id = WorldRegistry::SERVICES[3].1.interface_id();
    for method in Admission::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const governanceHeaders = {{");
    let id = WorldRegistry::SERVICES[4].1.interface_id();
    for method in Governance::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const reviewHeaders = {{");
    let id = WorldRegistry::SERVICES[5].1.interface_id();
    for method in Review::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
    println!("export const officeHeaders = {{");
    let id = WorldRegistry::SERVICES[6].1.interface_id();
    for method in Offices::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
}
