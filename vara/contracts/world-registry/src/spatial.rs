// Logical addresses only. A region is never an independent writer grant.
use super::*;

const CHUNK: i32 = 64;
const REGION: i32 = 16 * CHUNK;
const OFFSET: i32 = 524_288;
const WIDTH: i32 = OFFSET * 2 / REGION;

fn locate(id: u64) -> Option<((i32, i32), (i32, i32), (u8, u8), u32)> {
    let (x, z) = coordinates::coords(id)?;
    let chunk = (x.div_euclid(CHUNK), z.div_euclid(CHUNK));
    let offset = (x.rem_euclid(CHUNK) as u8, z.rem_euclid(CHUNK) as u8);
    // Zero stays reserved for the present whole-world writer.
    let key = 1 + (z + OFFSET) / REGION * WIDTH + (x + OFFSET) / REGION;
    Some(((x, z), chunk, offset, key as u32))
}

pub struct WorldGrid<'a>(pub(super) &'a WorldRegistry);

#[service]
impl WorldGrid<'_> {
    #[export]
    pub fn grid_manifest(&self) -> (([u8; 32], ActorId), u16, i32, i32, u16, u16, u32) {
        (
            (self.0.network, self.0.members[0]),
            1,
            -OFFSET,
            OFFSET - 1,
            CHUNK as u16,
            REGION as u16,
            0,
        )
    }

    #[export]
    pub fn locate(&self, plot: u64) -> Option<((i32, i32), (i32, i32), (u8, u8), u32)> {
        locate(plot)
    }
}

#[test]
fn canonical_address_across_negative_seams_and_edges() {
    use coordinates::id;
    let seams = [
        -OFFSET,
        -1025,
        -1024,
        -129,
        -128,
        -65,
        -64,
        -1,
        0,
        63,
        64,
        127,
        128,
        1023,
        1024,
        OFFSET - 1,
    ];
    for z in seams {
        for x in seams {
            let (point, (cx, cz), (dx, dz), region) = locate(id(x, z)).unwrap();
            assert_eq!(point, (x, z));
            assert_eq!((cx * 64 + i32::from(dx), cz * 64 + i32::from(dz)), point);
            assert!(dx < 64 && dz < 64);
            let n = region as i32 - 1;
            assert_eq!(
                (n % WIDTH - WIDTH / 2, n / WIDTH - WIDTH / 2),
                (x.div_euclid(1024), z.div_euclid(1024))
            );
        }
    }
    assert_eq!(locate(id(-OFFSET, -OFFSET)).unwrap().3, 1);
    assert_eq!(locate(id(OFFSET - 1, OFFSET - 1)).unwrap().3, 1 << 20);
    assert_eq!(locate(u64::MAX), None);
    assert_eq!(locate(65536 + (1 << 39) + (1 << 19)), None);
}
