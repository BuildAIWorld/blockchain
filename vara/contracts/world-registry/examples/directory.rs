#[allow(dead_code)]
#[path = "../src/entry.rs"]
mod entry;
use entry::{Admission, Directory, WorldRegistry};
include!("../../headers.rs");
headers!(WorldRegistry, Directory, Admission);
