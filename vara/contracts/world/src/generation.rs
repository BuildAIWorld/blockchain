// Surface 4. Stable cell order is also the tie breaker for new shared vertices.
// A cell has at most eight witnesses, including diagonal-only contacts.
use crate::*;
use terrain::Surface;

impl Geography {
    pub(crate) fn form(
        &mut self,
        x: i32,
        z: i32,
        r: &[u8; 32],
        origin: bool,
    ) -> (Surface, (u8, u8, i16)) {
        let mut corners = [None; 4];
        let (mut count, mut bed, mut mineral, mut humid, mut ridges) = (0, 0, 0, 0, 0);
        let (mut ports, mut open) = (0u8, 15u8);
        for dz in -1i32..=1 {
            for dx in -1i32..=1 {
                let Some(p) = self.plots.get(&id(x + dx, z + dz)) else {
                    continue;
                };
                let s = p.surface;
                for (i, h) in corners.iter_mut().enumerate() {
                    let a = (i as i32 & 1) - dx;
                    let b = (i as i32 >> 1) - dz;
                    if (0..2).contains(&a) && (0..2).contains(&b) {
                        let v = s.corners[(a + 2 * b) as usize];
                        assert!(h.is_none() || *h == Some(v));
                        *h = Some(v);
                    }
                }
                let edge = match (dx, dz) {
                    (-1, 0) => 0,
                    (1, 0) => 1,
                    (0, -1) => 2,
                    (0, 1) => 3,
                    _ => continue,
                };
                open &= !(1 << edge);
                ports |= ((p.habitat.0 >> (edge ^ 1)) & 1) << edge;
                count += 1;
                bed += s.height;
                mineral += s.vein;
                humid += i32::from(p.habitat.2);
                ridges += i32::from(s.relief > 28);
            }
        }
        let byte = |i: usize| i32::from(r[i]);
        let h = if count == 0 { 24 } else { bed / count };
        let ridge = byte(4) < 18 + 90 * ridges / count.max(1);
        let delta = if ridge {
            18 + byte(5) / 3
        } else if byte(5) < 32 {
            -24 - byte(6) / 4
        } else {
            byte(6) / 20 - 6
        };
        let corners = core::array::from_fn(|i| {
            corners[i].unwrap_or_else(|| {
                if origin {
                    24 + byte(7 + i) / 40
                } else {
                    (h + delta
                        + if ridge {
                            byte(7 + i) / 3 - 42
                        } else {
                            byte(7 + i) / 26 - 5
                        })
                    .clamp(-600, 4200)
                }
            })
        });
        let height = corners.iter().sum::<i32>() >> 2;
        let relief = corners.iter().max().unwrap() - corners.iter().min().unwrap();
        // Count discoveries, never nominate an unknown coordinate. A spring-fed
        // lake is mandatory by the 64th eligible discovery near each dry site.
        let mut due = false;
        let mut near = 0u16;
        if !origin {
            for (i, &center) in self.centers.iter().enumerate() {
                let (a, b) = coords(center).unwrap();
                if self.springs[i] < 64 && x.abs_diff(a) + z.abs_diff(b) <= 64 {
                    near |= 1 << i;
                    due |= self.springs[i] == 63;
                }
            }
        }
        let mut water = if origin {
            0
        } else if due {
            2
        } else if height <= 0 {
            1
        } else if ports != 0 || byte(11) < 7 {
            3
        } else if byte(12) < 6 {
            2
        } else {
            0
        };
        if water == 3 {
            // Prefer the opposite bank for a through river. Closed pockets drain into lakes.
            let mut side = if ports != 0 && r[13] < 165 {
                ports.trailing_zeros() as u8 ^ 1
            } else {
                r[14] & 3
            };
            for _ in 0..4 {
                if open & (1 << side) != 0
                    && neighbors(id(x, z)).nth(side as usize) != Some(Id::MAX)
                {
                    ports |= 1 << side;
                    break;
                }
                side = (side + 1) & 3;
            }
            if ports & open == 0 || r[15] < 38 {
                water = 2;
                ports &= !open;
            }
        }
        for i in 0..12 {
            if near & (1 << i) != 0 {
                self.springs[i] = if water >= 2 { 64 } else { self.springs[i] + 1 };
            }
        }
        let shore = !origin
            && ((water == 0 && corners.iter().any(|n| *n <= 0))
                || (water != 0 && corners.iter().any(|n| *n > 0)));
        let moisture = ((humid * 3 / count.max(1) + (byte(16) - 128) * 8) / 4
            + if water != 0 { 350 } else { 0 })
        .clamp(-1024, 1023);
        let vein =
            (mineral * 3 / count.max(1) / 4 + (byte(17) - 128) * 3 + if ridge { 180 } else { 0 })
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
            (180 + moisture + (byte(19) - 128) * 3 - cold.max(0) / 2).clamp(-1024, 1023)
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
            w.grid.revealed = 65536;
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
                w.grid.revealed = 65536;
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
            for a in x - 5..=x + 5 {
                for b in z - 5..=z + 5 {
                    if !w.plots.contains_key(&id(a, b)) {
                        grow(&mut w, a, b, 13)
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
