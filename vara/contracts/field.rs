// This integer mixer is for interpolation only. It is public and must never
// decide lottery winners, sale priority or other secret draws.

pub(crate) fn lattice(seed: u32, x: i32, z: i32) -> i32 {
    let mut v = seed
        .wrapping_add((x as u32).wrapping_mul(0x9e3779b1))
        .rotate_left(13)
        ^ (z as u32).wrapping_mul(0x85ebca77);
    v = (v ^ (v >> 16)).wrapping_mul(0x7feb352d);
    v = (v ^ (v >> 15)).wrapping_mul(0x846ca68b);
    (v >> 21) as i32 - 1024
}

// Distances in plots, always a power of two. Euclidean division also
// gives the same neighbouring samples on both sides of the zero axes.
pub(crate) fn field(seed: u32, x: i32, z: i32, shift: u32) -> i32 {
    let width = 1 << shift;
    let (a, b) = (x >> shift, z >> shift);
    let (dx, dz) = (x & (width - 1), z & (width - 1));
    let row = |i| lattice(seed, a, i) * (width - dx) + lattice(seed, a + 1, i) * dx;
    (row(b) * (width - dz) + row(b + 1) * dz) >> (2 * shift)
}
