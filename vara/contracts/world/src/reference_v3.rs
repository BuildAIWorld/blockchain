// Surface v3. Sample global vertices, never a neighbour's stored elevation.
use super::*;
use field::{field, lattice};

// One corner of the permanent bed in decimetres, relative to sea level.
// A broad shelf, local relief and a separate band of uplift. Fall off
// towards the coast so that a ridge cannot punch through the ocean.
fn bed(seed: u32, x: i32, z: i32) -> i32 {
    let shelf = 290 + field(seed, x, z, 9) + (field(seed ^ 1, x, z, 6) >> 3);
    let ridge = (field(seed ^ 2, x, z, 8) - 270).max(0);
    let uplift = ((ridge * ridge >> 6) * shelf.clamp(0, 256)) >> 8;
    shelf + uplift
}

// Coarse water classes only. Rivers and lakes here are masks, not a
// navigable watershed or a simulation of seasonal water levels.
fn water(seed: u32, x: i32, z: i32, height: i32, shift: u32) -> u8 {
    if height <= 0 {
        1
    } else if field(seed ^ 3, x, z, shift) > 800 || field(seed ^ 7, x, z, shift - 3) > 825 {
        2
    } else if field(seed ^ 4, x, z, shift + 1).abs() <= 12 {
        3
    } else {
        0
    }
}

pub(super) fn sample(seed: u32, x: i32, z: i32) -> Surface {
    let mut corners = [0; 4];
    // A river can cut across the interior even when the corners are dry.
    let mut river_min = i32::MAX;
    let mut river_max = i32::MIN;
    let mut wet = false;
    let mut dry = false;
    let mut low = i32::MAX;
    let mut high = i32::MIN;
    for (i, h) in corners.iter_mut().enumerate() {
        let (a, b) = (x + (i as i32 & 1), z + (i as i32 >> 1));
        *h = bed(seed, a, b);
        low = low.min(*h);
        high = high.max(*h);
        let stream = field(seed ^ 4, a, b, 7);
        river_min = river_min.min(stream);
        river_max = river_max.max(stream);
        let w = water(seed, a, b, *h, 6);
        wet |= w != 0;
        dry |= w == 0;
    }
    wet |= river_min <= 12 && river_max >= -12;
    let height = corners.iter().sum::<i32>() >> 2;
    // Classify the centre using the interpolated water fields at half cells.
    let center = water(seed, 2 * x + 1, 2 * z + 1, height, 7);
    let forest = field(seed ^ 5, x, z, 5);
    let vein = field(seed ^ 6, x, z, 5);
    Surface {
        corners,
        height,
        relief: high - low,
        water: center,
        shore: (wet || center != 0) && (dry || center == 0),
        forest,
        vein,
    }
}

// Inspect small-lake peaks on the same continuous field as the rest of
// the continent. A peak is only a cheap candidate. Verify the *actual*
// cell centre, including sea level. No artificial water at origin sites.
pub(super) fn freshwater(seed: u32, x: i32, z: i32) -> bool {
    for dz in -8..=8 {
        for dx in -8..=8 {
            let a = (x.div_euclid(8) + dx) * 8;
            let b = (z.div_euclid(8) + dz) * 8;
            if !(-128..128).contains(&a)
                || !(-128..128).contains(&b)
                || x.abs_diff(a) + z.abs_diff(b) > 64
                || lattice(seed ^ 7, a >> 3, b >> 3) <= 825
            {
                continue;
            }
            if matches!(sample(seed, a, b).water, 2 | 3) {
                return true;
            }
        }
    }
    false
}

impl Geography {
    // A single world-wide seed for the full coordinate domain. Reject
    // unsuitable samples before minting anything. Never patch a coastline.
    fn suitable(&self, seed: u32) -> bool {
        // Cheap coarse rejection before the detailed survey of 108 plots.
        if self.centers.iter().any(|&c| {
            let (x, z) = coords(c).unwrap();
            let h = bed(seed, x, z);
            water(seed, x, z, h, 6) != 0 || field(seed ^ 2, x, z, 8) > 400
        }) {
            return false;
        }
        self.centers.iter().all(|&c| {
            let (x, z) = coords(c).unwrap();
            // A walkable cross connects the centre to every habitable corner.
            let mut safe = 0;
            for dz in -1..=1 {
                for dx in -1..=1 {
                    let s = sample(seed, x + dx, z + dz);
                    if s.water != 0 || s.shore {
                        return false;
                    }
                    if is_plain(s.class()) {
                        safe += 1;
                    } else if dx == 0 || dz == 0 {
                        return false;
                    }
                }
            }
            safe >= 6 && freshwater(seed, x, z)
        })
    }
    pub(crate) fn select_surface(&mut self) {
        let mut seed = self.grid.seed;
        for _ in 0..128 {
            if self.suitable(seed) {
                self.grid.seed = seed;
                return;
            }
            seed = seed.wrapping_add(0x9e3779b9);
        }
        core::panic!("no suitable genesis");
    }
}
// Reproducible calibration of the actual contract sampler. No off-chain
// generator, route search or new production parameters.
#[cfg(test)]
#[test]
#[ignore = "33,554,432 cells; run optimized before changing survey or tariff"]
fn survey_spread_and_resources() {
    let mut classes = [0u64; 7];
    let mut wood = [(0u64, 0u64); 2];
    let mut ore = wood;
    let mut joint = 0;
    let mut seabed = 0;
    let mut empty = 0;
    let mut components = Vec::new();
    // Survey only. Never expose unrevealed terrain through the program.
    let mut distances = Vec::new();
    let mut dry_worlds = 0;

    let mut noise = 0x79a53ab5u32;
    for i in 0..32u32 {
        let mut m = Geography::create(Blake2s256::digest(i.to_le_bytes()).into());
        m.select_surface();
        for (index, (x0, z0)) in [0, -17000, 33000, -81000]
            .into_iter()
            .flat_map(|x| [0, 17000, -33000, 81000].map(|z| (x, z)))
            .enumerate()
        {
            let mut plain = vec![false; 65536];
            let mut nearest = vec![u32::MAX; m.centers.len()];
            for (j, available) in plain.iter_mut().enumerate() {
                let s = sample(
                    m.grid.seed,
                    x0 + (j % 256) as i32 - 128,
                    z0 + (j / 256) as i32 - 128,
                );
                let class = s.class();
                classes[(class + 2) as usize] += 1;
                *available = is_plain(class);
                if index == 0 && matches!(s.water, 2 | 3) {
                    // Unweighted four-neighbour distance within the initial square.
                    let (x, z) = coords(j as u64).unwrap();
                    for (&center, d) in m.centers.iter().zip(&mut nearest) {
                        let (a, b) = coords(center).unwrap();
                        *d = (*d).min(x.abs_diff(a) + z.abs_diff(b));
                    }
                }
                // A deterministic stream isolates suitability from global
                // depletion and from the arrival order of competing residents.
                noise ^= noise << 13;
                noise ^= noise >> 17;
                noise ^= noise << 5;
                let mut bytes = [0; 32];
                bytes[..4].copy_from_slice(&noise.to_le_bytes());
                let [trees, minerals] = s.stock(bytes, false);
                if s.water != 0 {
                    assert_eq!(trees, 0);
                    seabed += u64::from(s.water == 1 && minerals > 0);
                } else {
                    let w = &mut wood[usize::from(s.forest >= 250)];
                    w.0 += u64::from(trees);
                    w.1 += 1;
                    if matches!(class, 1 | 4) {
                        let o = &mut ore[usize::from(class == 4)];
                        o.0 += u64::from(minerals);
                        o.1 += 1;
                    }
                }
                joint += u64::from(trees > 0 && minerals > 0);
                empty += u64::from(minerals == 0);
            }
            if index != 0 {
                continue;
            }
            if nearest.iter().all(|&d| d == u32::MAX) {
                dry_worlds += 1;
            } else {
                assert!(nearest.iter().all(|&d| (2..=510).contains(&d)));
                distances.extend(nearest);
            }
            let mut largest = 0;
            for j in 0..65536 {
                if !mem::take(&mut plain[j]) {
                    continue;
                }
                let mut stack = vec![j];
                let mut size = 0;
                while let Some(n) = stack.pop() {
                    size += 1;
                    for next in neighbors(n as u64).filter(|&p| p < 65536) {
                        if mem::take(&mut plain[next as usize]) {
                            stack.push(next as usize);
                        }
                    }
                }
                largest = largest.max(size);
            }
            components.push(largest);
        }
    }
    distances.sort_unstable();
    assert_eq!(dry_worlds, 0);
    assert_eq!(distances.len(), 32 * 12);
    assert!(distances.last().unwrap() <= &64);
    let within = [16, 32, 64].map(|n| distances.partition_point(|&d| d <= n));
    println!(
        "freshwater: absent worlds {dry_worlds}, within 16/32/64 {within:?}, median {:?}, max {:?}",
        distances.get(distances.len() / 2),
        distances.last()
    );
    components.sort_unstable();
    println!(
        "classes {classes:?} wood {wood:?} ore {ore:?} joint {joint} seabed {seabed} zero ore {empty} largest {components:?}"
    );
    assert_eq!(classes.iter().sum::<u64>(), 33554432);
    for [(low, n), (high, k)] in [wood, ore] {
        assert!(high * n > low * k);
    }
    assert!(joint > 0 && seabed > 0 && empty > 0 && components[0] >= 6);
}
