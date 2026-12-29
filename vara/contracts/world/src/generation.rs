// Surface 5. Water level and bed are distinct from mean ground height.
// Flow = kind (dry, sea, lip, spring, blocked, enclosed, river), centre, outlet.
use crate::*;
use terrain::Surface;
pub type Flow = (u8, Option<i16>, Option<(u8, i16)>);

fn channel(
    corners: [i32; 4],
    height: i32,
    incoming: Option<i32>,
    open: u8,
    r: &[u8; 32],
    due: bool,
) -> (u8, Flow) {
    if height <= 0 && !due {
        return (1, (1, Some(0), None));
    }
    if incoming.is_none() && !due && r[12] >= 2 {
        return (0, (0, None, None));
    }
    let level = height.min(incoming.unwrap_or(height));
    if height - level + 1 > 20 {
        return (2, (2, None, None));
    }
    let centre = Some(level as i16);
    if due {
        return (2, (3, centre, None));
    }
    let mut low = i32::MAX;
    let mut best = [0; 4];
    let mut n = 0;
    for (d, (a, b)) in [(0, 2), (1, 3), (0, 1), (2, 3)].into_iter().enumerate() {
        if open & (1 << d) == 0 {
            continue;
        }
        let ground = (corners[a] + corners[b]) >> 1;
        let outlet = ground.min(level - 1);
        if outlet < 0 || ground - outlet + 1 > 20 || ground > low {
            continue;
        }
        if ground < low {
            low = ground;
            n = 0;
        }
        best[n] = d as u8;
        n += 1;
    }
    if n == 0 {
        return (2, (if open == 0 { 5 } else { 4 }, centre, None));
    }
    let out = best[usize::from(r[15]) % n];
    (3, (6, centre, Some((out, low.min(level - 1) as i16))))
}

impl Geography {
    pub(crate) fn form(
        &mut self,
        (x, z): (i32, i32),
        corners: [i32; 4],
        r: &[u8; 32],
        origin: bool,
    ) -> (Surface, (u8, u8, i16), Flow) {
        let (mut count, mut mineral, mut humid) = (0, 0, 0);
        let (mut ports, mut open) = (0, 0);
        let mut incoming = None;
        for (d, j) in adjacent((x, z)).into_iter().enumerate() {
            if j == CoordinateKey::MAX {
                continue;
            }
            let Some(p) = self.plots.get(&j) else {
                open |= 1 << d;
                continue;
            };
            if let Some((side, level)) = p.flow.2
                && usize::from(side) == d ^ 1
            {
                ports |= 1 << d;
                let v = i32::from(level);
                incoming = Some(v.min(incoming.unwrap_or(v)));
            }
            count += 1;
            mineral += p.surface.vein;
            humid += i32::from(p.habitat.2);
        }
        let n = count.max(1);
        let height = corners.iter().sum::<i32>() >> 2;
        let relief = corners.iter().max().unwrap() - corners.iter().min().unwrap();
        let mut near = 0u16;
        let mut due = false;
        if !origin {
            for (i, &site) in self.centers.iter().enumerate() {
                if self.springs[i] == 64 {
                    continue;
                }
                let (a, b) = coords(site).unwrap();
                if x.abs_diff(a) + z.abs_diff(b) <= 64 {
                    near |= 1 << i;
                    due |= self.springs[i] == 63;
                }
            }
        }
        let (water, flow) = if origin {
            (0, (0, None, None))
        } else {
            channel(corners, height, incoming, open, r, due)
        };
        if let Some((side, _)) = flow.2 {
            ports |= 1 << side;
        }
        while near != 0 {
            let spring = &mut self.springs[near.trailing_zeros() as usize];
            *spring = if water >= 2 { 64 } else { *spring + 1 };
            near &= near - 1;
        }
        let shore = corners.iter().any(|&h| (h > 0) == (water != 0));
        let byte = |i: usize| i32::from(r[i]);
        // Genesis rounds the combined value. Expansion truncates inheritance first.
        let moisture = if origin {
            (humid * 3 / n + (byte(16) - 128) * 8) / 4
        } else {
            3 * humid / (4 * n) + 2 * (byte(16) - 128) + if water != 0 { 350 } else { 0 }
        };
        let moisture = moisture.clamp(-1024, 1023);
        let ridge = if origin {
            // All genesis corners are 24..=30 dm. No genesis neighbor can exceed
            // the 28 dm relief threshold, so the neighbor bonus is always zero.
            byte(4) < 18
        } else {
            relief > 28
        };
        let vein = (mineral * 3 / (4 * n) + (byte(17) - 128) * 3 + if ridge { 180 } else { 0 })
            .clamp(-1024, 1023);
        let lat = ((81920 - z).div_euclid(2048)).clamp(-10, 80);
        let cold = (lat - 35) * 12 + height.max(0) / 6;
        let family = if water != 0 || cold > 620 {
            0
        } else if byte(18) < (cold + 260) / 3 {
            1
        } else {
            2
        };
        let forest = if family == 0 {
            -1024
        } else {
            (180 + moisture + (byte(19) - 128) * 3).clamp(-1024, 1023)
        };
        (
            Surface {
                corners,
                height,
                relief,
                water,
                shore,
                forest,
                vein,
            },
            (ports, family, moisture as i16),
            flow,
        )
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn grow(w: &mut Geography, x: i32, z: i32, seed: u8) {
        let i = id(x, z);
        let p = w.reveal(i, 1, Blake2s256::digest((seed, i).encode()).into(), 1);
        w.plots.insert(i, p);
    }
    #[test]
    fn opposing_fronts_hole_and_shared_corners() {
        for seed in 0..64 {
            let mut w = Geography::default();
            for z in 0..3 {
                w.origin_corners(id(-2, z), &[1; 32]);
                w.origin_corners(id(2, z), &[1; 32]);
            }
            for x in [-1, 1, 0] {
                for z in [0, 2, 1] {
                    grow(&mut w, x, z, seed);
                }
            }
            for (&i, p) in &w.plots {
                for (d, j) in neighbors(i).enumerate() {
                    let Some(q) = w.plots.get(&j) else { continue };
                    assert_eq!((p.habitat.0 >> d) & 1, (q.habitat.0 >> (d ^ 1)) & 1);
                    for k in 0..4 {
                        if (k >> (d / 2)) & 1 == d % 2 {
                            assert_eq!(p.surface.corners[k], q.surface.corners[k ^ (1 << (d / 2))])
                        }
                    }
                }
            }
        }
    }
    #[test]
    fn history_climate_and_freshwater() {
        let mut polar = [0; 3];
        let mut trees = [0; 2];
        for seed in 0..=255 {
            for (i, z) in [-400000, 81920].into_iter().enumerate() {
                let mut w = Geography::default();
                w.origin_corners(id(-1, z), &[1; 32]);
                grow(&mut w, 0, z, seed);
                let p = &w.plots[&id(0, z)];
                if i == 0 {
                    polar[if p.elevation <= 0 {
                        0
                    } else if p.elevation >= 3 {
                        1
                    } else {
                        2
                    }] += 1;
                }
                trees[i] += p.initial[0];
            }
        }
        assert!(polar.iter().all(|&n| n > 0));
        assert!(trees[0] < trees[1]);
        let mut w = Geography::create([9; 32]);
        for c in w.centers.clone() {
            let (x, z) = coords(c).unwrap();
            for radius in 2..=5 {
                for a in x - radius..=x + radius {
                    for b in z - radius..=z + radius {
                        if !w.plots.contains_key(&id(a, b)) {
                            grow(&mut w, a, b, 13)
                        }
                    }
                }
            }
            assert!(w.plots.iter().any(|(i, p)| {
                let (a, b) = coords(*i).unwrap();
                x.abs_diff(a) + z.abs_diff(b) <= 64 && p.surface.water >= 2
            }));
        }
    }
}

#[test]
fn rivers_descend_or_pool_without_breaking_a_shared_port() {
    let draw = [0; 32];
    let (water, (kind, centre, out)) = channel([25, 23, 25, 23], 24, Some(24), 14, &draw, false);
    assert_eq!((water, kind, centre, out), (3, 6, Some(24), Some((1, 23))));
    assert_eq!(
        channel([23, 90, 23, 90], 56, Some(23), 14, &draw, false),
        (2, (2, None, None))
    );
    assert_eq!(
        channel([-4; 4], -4, Some(0), 0, &draw, false),
        (1, (1, Some(0), None))
    );
    assert_eq!(
        channel([55; 4], 55, Some(36), 14, &draw, false),
        (2, (4, Some(36), None))
    );
    assert_eq!(
        channel([3; 4], 3, None, 0, &draw, true),
        (2, (3, Some(3), None))
    );
}

#[test]
fn full_batch_preserves_anchors_and_inherits_direction_and_water_level() {
    let mut w = Geography::create([7; 32]);
    let (x, z) = coords(w.centers[0]).unwrap();
    let anchors = w.vertices.clone();
    let mut links = 0;
    for round in 1u32..=8 {
        let cells: Vec<_> = (0..64)
            .map(|i| {
                let k = id(x + 2 + i % 8, z + 8 * (round as i32 - 1) + i / 8);
                let mut r: [u8; 32] = Blake2s256::digest((round, k).encode()).into();
                // Force springs into this fixture so outlet checks cannot pass vacuously.
                if i % 8 == 0 {
                    r[12] = 0;
                }
                (k, r)
            })
            .collect();
        w.extend(cells.iter().copied());
        for (i, r) in cells {
            let p = w.issue(i, 1, r, round);
            w.plots.insert(i, p);
        }
    }
    for (k, value) in anchors {
        assert_eq!(w.vertices[&k], value);
    }
    for (&cell, p) in &w.plots {
        for (d, j) in neighbors(cell).enumerate() {
            let Some(q) = w.plots.get(&j) else {
                continue;
            };
            assert_eq!((p.habitat.0 >> d) & 1, (q.habitat.0 >> (d ^ 1)) & 1);
            if let Some((side, level)) = p.flow.2
                && usize::from(side) == d
            {
                assert!(p.flow.1.unwrap() > level && level >= 0);
                assert!(q.flow.1.is_none_or(|l| l <= level));
                links += 1;
            }
        }
    }
    assert!(links > 0);
}
