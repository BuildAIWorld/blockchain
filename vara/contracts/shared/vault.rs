// A scope below HISTORY, disjoint from all geography scopes. The constructor's
// 32-byte context identifies the bucket and its schema generation.
pub const VAULT: u32 = 1 << 24;
pub const LAND: u8 = 1;
pub const BAG: u8 = 2;
pub const POSITION: u8 = 3;
pub type Bucket = (u8, u64);
pub type Entry = (u64, u64, sails_rs::Vec<u8>);
pub const BATCH: usize = 64;
pub fn bucket(role: u8, key: u64) -> Option<Bucket> {
    match role {
        LAND => crate::region::region(key).map(|r| (role, u64::from(r))),
        POSITION if key > 0 => Some((role, (key - 1) >> 19)),
        BAG if key > 0 => Some((role, (key - 1) >> 20)),
        _ => None,
    }
}
pub fn label((role, index): Bucket) -> [u8; 32] {
    let mut tag = [0; 32];
    tag[0] = role;
    tag[1..9].copy_from_slice(&index.to_le_bytes());
    tag[9] = 1;
    tag
}
pub fn parse(tag: [u8; 32]) -> Option<Bucket> {
    let index = u64::from_le_bytes(tag[1..9].try_into().ok()?);
    let valid = match tag[0] {
        LAND => (1..=u64::from(crate::region::REGIONS)).contains(&index),
        POSITION => index <= u64::MAX >> 19,
        BAG => index <= u64::MAX >> 20,
        _ => false,
    };
    let scope = (tag[0], index);
    (valid && tag == label(scope)).then_some(scope)
}
