// Surface v3. Sample global vertices, never a neighbour's stored elevation.
use crate::*;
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

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Surface {
    pub(crate) corners: [i32; 4],
    pub(crate) height: i32,
    pub(crate) relief: i32,
    pub(crate) water: u8,
    pub(crate) shore: bool,
    pub(crate) forest: i32,
    pub(crate) vein: i32,
}

fn sample(seed: u32, x: i32, z: i32) -> Surface {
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

// The old Page / Title field remains a compact gameplay class, not metres.
// Keep permanent terrain and mutable stocks separate.
impl Surface {
    fn class(&self) -> i8 {
        if self.water != 0 {
            return 1 - self.water as i8;
        }
        if self.relief > 40 {
            return 4;
        }
        if self.shore || self.relief > 12 {
            return 3;
        }
        if self.height >= 1000 { 2 } else { 1 }
    }
    fn stock(&self, noise: [u8; 32], origin: bool) -> [u32; 2] {
        let wood = if self.water != 0 {
            0
        } else {
            let suitability = (self.forest + 850 - self.relief * 6).clamp(0, 1600) as u32;
            (suitability * (10 + u32::from(noise[2] % 24))) / 1600
        };
        let ore = if self.water != 0 && self.vein < 600 {
            0
        } else {
            let rock = (self.vein + 720 + self.relief * 4).clamp(0, 1600) as u32;
            (rock * (1 + u32::from(noise[3] % 20))) / 1600
        };
        if origin {
            [wood.max(4), ore.max(1)]
        } else {
            [wood, ore]
        }
    }
}

// Inspect small-lake peaks on the same continuous field as the rest of
// the continent. A peak is only a cheap candidate. Verify the *actual*
// cell centre, including sea level. No artificial water at origin sites.
fn freshwater(seed: u32, x: i32, z: i32) -> bool {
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
    pub(crate) fn visible_surface(&self, plot: Id) -> Option<(Surface, &Plot)> {
        let p = self.plots.get(&plot)?;
        let (x, z) = coords(plot)?;
        Some((sample(self.grid.seed, x, z), p))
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

    pub(crate) fn reveal(&mut self, id: Id, owner: u64, noise: [u8; 32], round: u32) -> Plot {
        assert!(!self.plots.contains_key(&id));
        let (x, z) = coords(id).unwrap();
        let surface = sample(self.grid.seed, x, z);
        let elevation = surface.class();
        let [wood, ore] = surface.stock(noise, round == 0);
        let wood = u64::from(wood).min(self.wood) as u32;
        let ore = u64::from(ore).min(self.ore) as u32;
        self.wood -= u64::from(wood);
        self.ore -= u64::from(ore);
        #[cfg(feature = "colocated")]
        {
            self.delivered = [WOOD - self.wood, ORE - self.ore];
        }
        self.grid.record(id);
        self.atlas.mark(x, z);
        self.habitable += is_plain(elevation) as u64;
        Plot {
            #[cfg(feature = "colocated")]
            owner: Default::default(),
            #[cfg(feature = "colocated")]
            prepared: Default::default(),
            #[cfg(feature = "colocated")]
            rights: Default::default(),
            #[cfg(feature = "colocated")]
            wood,
            #[cfg(feature = "colocated")]
            ore,
            initial: [wood, ore],
            discoverer: owner,
            until: 0,
            sale: elevation > 0 && (round == 0 || noise[1] >= 36),
            elevation,
            round,
        }
    }
}

pub struct WorldSurface<'a>(pub(crate) &'a World);
#[service]
impl WorldSurface<'_> {
    #[export]
    pub fn surface_at(&self, plot: u64) -> Option<([i32; 4], i32, u16, u8, bool, i8, i16, i16)> {
        let s = self.0.state.borrow();
        let (g, p) = s.visible_surface(plot)?;
        Some((
            g.corners,
            g.height,
            g.relief as u16,
            g.water,
            g.shore,
            p.elevation,
            g.forest as i16,
            g.vein as i16,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absolute_edges_match_at_origin_chunk_region_and_old_id_boundaries() {
        let seams = [
            -524288, -1025, -257, -129, -65, -33, -1, 0, 31, 63, 127, 255, 1023, 524286,
        ];
        for x in seams {
            for z in seams {
                let here = sample(9123, x, z);
                let east = sample(9123, x + 1, z);
                let south = sample(9123, x, z + 1);
                let diagonal = sample(9123, x + 1, z + 1);
                let [_, ne, sw, se] = here.corners;
                assert_eq!([ne, se], [east.corners[0], east.corners[2]]);
                assert_eq!([sw, se], [south.corners[0], south.corners[1]]);
                assert_eq!(se, diagonal.corners[0]);
            }
        }
    }

    #[test]
    fn original_stocks_and_edges_are_independent_of_reveal_order() {
        let mut a = Geography::create([0; 32]);
        let mut b = Geography::create([0; 32]);
        let c = a.centers[0];
        let ids = [c + 2, c - 2, c + 512, c - 512];
        for (s, order) in [(&mut a, ids), (&mut b, [ids[3], ids[2], ids[1], ids[0]])] {
            for tile in order {
                assert!(s.visible_surface(tile).is_none());
                let p = s.reveal(tile, 1, [3; 32], 1);
                s.plots.insert(tile, p);
            }
        }
        assert_eq!(a.plots, b.plots);
        for (k, budget, left) in [(0, WOOD, a.wood), (1, ORE, a.ore)] {
            assert_eq!(
                budget,
                left + a
                    .plots
                    .values()
                    .map(|p| u64::from(p.initial[k]))
                    .sum::<u64>()
            );
        }
        b.wood = 1;
        b.ore = 0;
        let p = b.reveal(c + 3, 1, [4; 32], 2);
        assert!(p.initial[0] <= 1 && p.initial[1] == 0);
    }

    #[test]
    #[should_panic]
    fn never_reveal_an_existing_plot_twice() {
        let mut a = Geography::create([0; 32]);
        a.reveal(a.centers[0], 2, [5; 32], 1);
    }

    #[test]
    fn genesis_screen_and_surface_distribution() {
        let mut max_attempts = 0;
        let mut attempts = 0;
        let mut counts = [0; 7];
        for i in 0..256u32 {
            let seed: [u8; 32] = Blake2s256::digest(i.to_le_bytes()).into();
            let world = Geography::create(seed);
            let start = u32::from_le_bytes(seed[24..28].try_into().unwrap());
            let tries = (0..128u32)
                .find(|n| start.wrapping_add(n.wrapping_mul(0x9e3779b9)) == world.grid.seed)
                .unwrap()
                + 1;
            max_attempts = max_attempts.max(tries);
            attempts += tries;
            for &center in &world.centers {
                let mut safe = 0;
                for dz in -1..=1 {
                    for dx in -1..=1 {
                        let (x, z) = coords(center).unwrap();
                        let p = &world.plots[&id(x + dx, z + dz)];
                        let s = sample(world.grid.seed, x + dx, z + dz);
                        assert!(p.sale && s.water == 0 && !s.shore);
                        assert_eq!(p.elevation, s.class());
                        if dx == 0 || dz == 0 {
                            assert!(is_plain(p.elevation));
                        }
                        safe += is_plain(p.elevation) as u8;
                    }
                }
                assert!(safe >= 6);
                let (x, z) = coords(center).unwrap();
                assert!(freshwater(world.grid.seed, x, z));
            }
            for x in -16..16 {
                for z in -16..16 {
                    let s = sample(world.grid.seed, x * 8071, z * 7457);
                    counts[(s.class() + 2) as usize] += 1;
                }
            }
        }
        println!(
            "Surface counts {counts:?}; 256 seeds: attempts {attempts}, maximum {max_attempts}"
        );
        // Changes to the reference distribution require reviewing the generator version.
        assert_eq!(counts, [4400, 4007, 66141, 143710, 8076, 23579, 12231]);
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
        let m = Geography::create(Blake2s256::digest(i.to_le_bytes()).into());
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
