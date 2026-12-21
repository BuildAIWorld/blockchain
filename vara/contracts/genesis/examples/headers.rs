use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
use world_genesis::{Genesis, ResidentIdentity, Trade, Wilderness, WorldCatalog, WorldSurface};

fn print_header(name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("  {name}: '0x{}',", sails_rs::hex::encode(bytes));
}

fn main() {
    println!("// Generated from the Sails contract by cargo run --example headers");
    println!("export const genesisHeaders = {{");
    print_header("New", InterfaceId::zero(), 0);
    let id = Genesis::SERVICES[0].1.interface_id();
    for method in Wilderness::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const catalogHeaders = {{");
    let id = Genesis::SERVICES[1].1.interface_id();
    for method in WorldCatalog::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const residentHeaders = {{");
    let id = Genesis::SERVICES[2].1.interface_id();
    for method in ResidentIdentity::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");

    println!("export const surfaceHeaders = {{");
    let id = Genesis::SERVICES[3].1.interface_id();
    for method in WorldSurface::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
    println!("export const tradeHeaders = {{");
    let id = Genesis::SERVICES[4].1.interface_id();
    for method in Trade::METHODS {
        print_header(method.name, id, method.entry_id);
    }
    println!("}} as const");
    #[cfg(not(feature = "rehearsal"))]
    {
        use world_genesis::{WorldAtlas, WorldClimate};
        println!("export const atlasHeaders = {{");
        let id = Genesis::SERVICES[8].1.interface_id();
        for method in WorldAtlas::METHODS {
            print_header(method.name, id, method.entry_id);
        }
        println!("}} as const");
        println!("export const climateHeaders = {{");
        let id = Genesis::SERVICES[5].1.interface_id();
        for method in WorldClimate::METHODS {
            print_header(method.name, id, method.entry_id);
        }
        println!("}} as const");
        use world_genesis::{WorldExploration, WorldMobility};
        println!("export const mobilityHeaders = {{");
        let id = Genesis::SERVICES[6].1.interface_id();
        for method in WorldMobility::METHODS {
            print_header(method.name, id, method.entry_id);
        }
        println!("}} as const");
        println!("export const explorationHeaders = {{");
        let id = Genesis::SERVICES[7].1.interface_id();
        for method in WorldExploration::METHODS {
            print_header(method.name, id, method.entry_id);
        }
        println!("}} as const");
    }
}
