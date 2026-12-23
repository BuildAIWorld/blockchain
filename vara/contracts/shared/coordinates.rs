// Canonical v1 plot encoding shared by the ledger and world registry.
pub type Id = u64;
pub type Chunk = (i32, i32);
const STRIDE: u64 = 1 << 20;
const OFFSET: i32 = 1 << 19;

// Preserve every v1 ID. External coordinates have a single canonical encoding.
pub fn id(x: i32, z: i32) -> Id {
    // Keep the four mask bits aligned even where a neighbour cannot be encoded.
    if !(-524288..524288).contains(&x) || !(-524288..524288).contains(&z) {
        return Id::MAX;
    }
    if (-128..128).contains(&x) && (-128..128).contains(&z) {
        ((z + 128) * 256 + x + 128) as Id
    } else {
        65536 + (z + OFFSET) as u64 * STRIDE + (x + OFFSET) as u64
    }
}
pub fn coords(i: Id) -> Option<Chunk> {
    if i < 65536 {
        return Some(((i % 256) as i32 - 128, (i / 256) as i32 - 128));
    }
    let k = i - 65536;
    if k >= STRIDE * STRIDE {
        return None;
    }
    let p = ((k % STRIDE) as i32 - OFFSET, (k / STRIDE) as i32 - OFFSET);
    (id(p.0, p.1) == i).then_some(p)
}
