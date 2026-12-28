// Canonical 40-bit plot key shared by the ledger and world registry.
pub type Id = u64;
pub type Chunk = (i32, i32);
const STRIDE: u64 = 1 << 20;
const OFFSET: i32 = 1 << 19;

// Keys sort by signed row and then signed column.
pub fn id(x: i32, z: i32) -> Id {
    // Keep the four mask bits aligned even where a neighbour cannot be encoded.
    if !(-524288..524288).contains(&x) || !(-524288..524288).contains(&z) {
        return Id::MAX;
    }
    (z + OFFSET) as u64 * STRIDE + (x + OFFSET) as u64
}
pub fn coords(k: Id) -> Option<Chunk> {
    (k < STRIDE * STRIDE).then(|| ((k % STRIDE) as i32 - OFFSET, (k / STRIDE) as i32 - OFFSET))
}
