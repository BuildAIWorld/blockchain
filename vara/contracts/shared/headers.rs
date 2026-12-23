// Build-time Sails metadata only. Do not link into a program.
use sails_rs::meta::{InterfaceId, ProgramMeta, SailsMessageHeader, ServiceMeta};
fn print_header(service: &str, name: &str, id: InterfaceId, entry: u16) {
    let bytes = SailsMessageHeader::v1(id, entry, 0).to_bytes();
    println!("{service}.{name} 0x{}", sails_rs::hex::encode(bytes));
}
macro_rules! headers {
    ($program:ty, $($service:ident),+) => {
        fn main(){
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
