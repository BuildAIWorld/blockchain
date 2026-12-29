// Canonical 40-bit plot key shared by the ledger and world registry.
pub type CoordinateKey = u64;
pub type Point = (i32, i32);
// The internal numeric key is canonical for spatial ordering, partition
// routing and draw preimages. Public plot arguments use signed points.

const STRIDE: u64 = 1 << 20;
const OFFSET: i32 = 1 << 19;

// Keys sort by signed row and then signed column.
pub fn id(x: i32, y: i32) -> CoordinateKey {
    // Keep the four mask bits aligned even where a neighbour cannot be encoded.
    if !(-524288..524288).contains(&x) || !(-524288..524288).contains(&y) {
        return CoordinateKey::MAX;
    }
    (y + OFFSET) as u64 * STRIDE + (x + OFFSET) as u64
}
pub fn coords(k: CoordinateKey) -> Option<Point> {
    (k < STRIDE * STRIDE).then(|| ((k % STRIDE) as i32 - OFFSET, (k / STRIDE) as i32 - OFFSET))
}

pub fn to_key((x, y): Point) -> CoordinateKey {
    id(x, y)
}

pub fn to_point(key: CoordinateKey) -> Point {
    coords(key).expect("stored coordinate")
}

#[test]
fn canonical_coordinates_and_sampling_bytes() {
    for (p, k) in [
        ((-524288, -524288), 0u64),
        ((-1, 0), (1 << 39) + (1 << 19) - 1),
        ((0, 0), (1 << 39) + (1 << 19)),
        ((3, -7), (524288u64 - 7) * 1048576 + 524291),
        ((524287, 524287), (1 << 40) - 1),
    ] {
        assert_eq!(to_key(p).to_le_bytes(), k.to_le_bytes());
        assert_eq!(to_point(k), p);
    }
    assert!(to_key((524287, -1)) < to_key((-524288, 0)));
    for p in [
        (-524289, 0),
        (0, 524288),
        (i32::MIN, i32::MAX),
        (524288, 0),
        (0, -524289),
    ] {
        assert_eq!(coords(to_key(p)), None);
    }
}
