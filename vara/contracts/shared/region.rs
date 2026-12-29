// Grid 2 signed regions, ordered by z then x. Zero is not a geographic region.
pub const REGIONS: u32 = 1 << 20;
pub const HISTORY: u32 = 1 << 31;
pub const SEGMENT: u32 = 128;
pub type Row = [[u8; 23]; 2];
pub fn region(key: u64) -> Option<u32> {
    (key < 1 << 40).then(|| 1 + (((key >> 30) << 10) | ((key >> 10) & 1023)) as u32)
}
