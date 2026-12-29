// Build-time Sails metadata only. Do not link into a program.
use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
fn print_header(service: &str, name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("{service}.{name} 0x{}", sails_rs::hex::encode(bytes));
}
// Emit the SCALE input and output types for a selected service. Resolve each
// generated argument record by its registered name, preserving declaration order.
fn print_service<S: ServiceMeta>(name: &str) {
    use sails_rs::prelude::type_info::{Registry, ast::TypeDef};
    assert!(matches!(name, "WorldActivity" | "ActivityLog" | "WorldTiles" | "GeographyView" | "WorldAtlas" | "Partitions" | "Storage"));
    let mut types = Registry::new();
    println!("service {name} {{");
    for (kind, meta) in [
        ("command", S::META.commands()),
        ("query", S::META.queries()),
    ] {
        let TypeDef::Enum(methods) = meta.type_def(&mut types).unwrap().def else {
            panic!("expected Sails method enum");
        };
        for method in methods.variants {
            let fields = method.def.fields;
            let input = fields[0].type_decl.to_string();
            let TypeDef::Struct(params) = &types.get_type_by_name(&input).unwrap().1.def else {
                panic!("expected Sails argument record");
            };
            let args = params
                .fields
                .iter()
                .map(|p| format!("{}: {}", p.name.as_deref().unwrap(), p.type_decl))
                .collect::<Vec<_>>()
                .join(", ");
            let mut result = fields[1].type_decl.to_string();
            if let Some(error) = fields.get(2) {
                result = format!("Result<{result}, {}>", error.type_decl);
            }
            println!("  {kind} {}({args}) -> {result};", method.name);
        }
    }
    println!("}}");
}
macro_rules! headers {
    ($program:ty, $($service:ident),+) => {
        fn main(){
            if let Some(service) = std::env::args().nth(1) {
                $(
                    if service == stringify!($service) {
                        return print_service::<$service>(&service);
                    }
                )+
                panic!("unknown service {service}");
            }
            print_header("Program","New",InterfaceId::zero(),0);
            let mut ids=<$program>::SERVICES.iter();
            $(
                let id=ids.next().unwrap().1.interface_id();
                for m in $service::METHODS {
                    print_header(stringify!($service),m.name,id,m.entry_id);
                }
            )+
            assert!(ids.next().is_none());
        }
    }
}
