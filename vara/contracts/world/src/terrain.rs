use crate::*;
#[derive(Clone, Copy, Debug, PartialEq, Encode)]
#[codec(crate=scale_codec)]
pub(crate) struct Surface {
    pub(crate) corners: [i32; 4],
    pub(crate) height: i32,
    pub(crate) relief: i32,
    pub(crate) water: u8,
    pub(crate) shore: bool,
    pub(crate) forest: i32,
    pub(crate) vein: i32,
}

// The immutable region row carries the class. Heights are in decimetres.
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
    fn stock(&self, noise: [u8; 32]) -> [u32; 2] {
        let wood = if self.water != 0 {
            0
        } else {
            let suitability = (self.forest + 850 - self.relief * 6).clamp(0, 1600) as u32;
            (suitability * (10 + u32::from(noise[2] % 24))) / 1600
        };
        let ore = if self.water != 0 && self.vein < 600 {
            0
        } else {
            let rock = (self.vein + 720).clamp(0, 1600) as u32;
            (rock * (1 + u32::from(noise[3] % 20))) / 1600
        };
        [wood, ore]
    }
}

impl Geography {
    #[cfg(test)]
    pub(crate) fn reveal(
        &mut self,
        id: CoordinateKey,
        owner: u64,
        noise: [u8; 32],
        round: u32,
    ) -> Plot {
        self.extend(core::iter::once((id, noise)));
        self.issue(id, owner, noise, round)
    }

    pub(crate) fn issue(
        &mut self,
        id: CoordinateKey,
        owner: u64,
        noise: [u8; 32],
        round: u32,
    ) -> Plot {
        assert!(!self.plots.contains_key(&id));
        let point = self.grid.record(id);
        let corners = self.corners_at(point).map(|p| p.0);
        let origin = round == 0;
        let (surface, habitat, flow) = self.form(point, corners, &noise, origin);
        let elevation = surface.class();
        let [wood, ore] = surface.stock(noise);
        let wood = u64::from(wood).min(self.wood) as u32;
        let ore = u64::from(ore).min(self.ore) as u32;
        self.wood -= u64::from(wood);
        self.ore -= u64::from(ore);
        self.habitable += is_plain(elevation) as u64;
        Plot {
            surface,
            habitat,
            flow,
            initial: [wood, ore],
            discoverer: owner,
            until: 0,
            elevation,
            round,
        }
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
                let mut w = Geography::default();
                let here = id(x, z);
                let cells = [id(x + 1, z), id(x, z + 1), id(x + 1, z + 1)];
                w.start_field(here, &[32; 32]);
                let [_, ne, sw, se] = w.corners(here);
                let noise =
                    stdiff::Draw::new(stdiff::Domain::Terrain, [17; 32]).field(cells.into_iter());
                w.extend(cells.into_iter().zip(noise));
                let [east, south, diagonal] = cells.map(|key| w.corners(key));
                assert_eq!([ne, se], [east[0], east[2]]);
                assert_eq!([sw, se], [south[0], south[1]]);
                assert_eq!(se, diagonal[0]);
            }
        }
    }

    #[test]
    fn climate_and_relief_have_only_one_weighted_path() {
        let mut w = Geography::default();
        let r = [128; 32];
        let (mut g, a, _) = w.form((0, 0), [30; 4], &r, false);
        let (other, b, _) = w.form((0, 81920), [30; 4], &r, false);
        assert_eq!(a.1, 2);
        assert_eq!(a, b);
        assert_eq!(g.forest, other.forest);
        let low = g.stock(r);
        g.relief = 80;
        let high = g.stock(r);
        assert_eq!(low[1], high[1]);
        assert_ne!(low[0], high[0]);
        let (ridge, _, _) = w.form((0, 0), [10, 50, 10, 50], &r, false);
        assert_eq!(ridge.vein, g.vein + 180);
        assert_ne!(ridge.stock(r)[1], low[1]);
        assert_eq!(w.form((0, -100000), [900; 4], &r, false).0.forest, -1024);
    }

    #[test]
    fn current_surface_distribution_and_pool_conservation() {
        let mut classes = [0u32; 7];
        for seed in 0..16u8 {
            let mut w = Geography::create([seed; 32]);
            let (x, z) = coords(w.centers[3]).unwrap();
            let first = w.grid.revealed;
            for batch in 0..8 {
                for player in 0..4 {
                    let cells = (0..16)
                        .map(|i| id(x + 2 + 8 * batch + i % 8, z + 2 * player + i / 8))
                        .collect();
                    w.pending.insert(player as u64 + 1, cells);
                }
                let mut record = sampling::Record {
                    sealed_ms: sampling::GENESIS,
                    first: Some((8, 1, [seed + 17; 32])),
                    last: Some((10, 2, [seed + 1; 32])),
                    ..Default::default()
                };
                let (draw, terrain, source) = record
                    .finish(
                        [5; 32],
                        w.round,
                        8,
                        3,
                        [[9; 16]; 3],
                        10,
                        8,
                        sampling::GENESIS + 6000,
                    )
                    .unwrap();
                if std::env::var_os("STDIFF_EXPORT").is_some() {
                    println!(
                        "seeds {seed} {} {} {}",
                        w.round,
                        sails_rs::hex::encode(draw),
                        sails_rs::hex::encode(terrain)
                    );
                }
                w.settle_with_terrain(draw, terrain, source, 10);
            }
            assert_eq!(w.grid.revealed, first + 512);
            assert_eq!(w.plots.len() as u64, w.grid.revealed);
            let mut remaining = [w.wood, w.ore];
            for (&key, plot) in w.plots.iter() {
                let (x, z) = coords(key).unwrap();
                assert_eq!(id(x, z), key);
                if std::env::var_os("STDIFF_EXPORT").is_some() {
                    let g = plot.surface;
                    let mut row = vec![
                        i64::from(seed),
                        i64::from(plot.round),
                        key as i64,
                        i64::from(x),
                        i64::from(z),
                    ];
                    for (h, d) in w.corners(key) {
                        row.extend([i64::from(h), i64::from(d)]);
                    }
                    row.extend([g.height, g.relief, g.forest, g.vein].map(i64::from));
                    row.extend([
                        i64::from(plot.elevation),
                        i64::from(g.water),
                        i64::from(g.shore),
                        i64::from(plot.habitat.0),
                        i64::from(plot.habitat.1),
                        i64::from(plot.habitat.2),
                        i64::from(plot.flow.0),
                        i64::from(plot.flow.1.unwrap_or(i16::MIN)),
                        plot.flow.2.map_or(-1, |v| i64::from(v.0)),
                        plot.flow.2.map_or(0, |v| i64::from(v.1)),
                        i64::from(plot.initial[0]),
                        i64::from(plot.initial[1]),
                    ]);
                    println!("sample {row:?}");
                }
                if plot.round != 0 {
                    classes[(plot.elevation + 2) as usize] += 1;
                }
                for (budget, stock) in remaining.iter_mut().zip(plot.initial) {
                    *budget += u64::from(stock);
                }
            }
            assert_eq!(remaining, [WOOD, ORE]);
        }
        println!("surface 7 classes -2..4: {classes:?}");
        assert_eq!(classes.iter().sum::<u32>(), 8192);
        assert!(classes[..3].iter().sum::<u32>() > 0);
        assert!(classes[3] > 0 && classes[5] > 0 && classes[6] > 0);
    }

    #[test]
    fn original_stocks_and_edges_are_independent_of_reveal_order() {
        let mut a = Geography::create([0; 32]);
        let mut b = Geography::create([0; 32]);
        let c = a.centers[0];
        let ids = [c + 2, c - 2, c + (2 << 20), c - (2 << 20)];
        for (s, order) in [(&mut a, ids), (&mut b, [ids[3], ids[2], ids[1], ids[0]])] {
            for tile in order {
                assert!(!s.plots.contains_key(&tile));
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
    fn genesis_is_time_only_at_slot_zero_and_uses_real_stocks() {
        let mut water = false;
        let mut dry = false;
        for i in 0..32 {
            let mut a = Geography::unopened(&[(0, 0)]);
            let mut b = Geography::unopened(&[(524286, -524287), (-524287, 524286)]);
            a.generate([i; 32]);
            b.generate([i; 32]);
            assert_eq!(a.plots[&id(0, 0)], b.plots[&b.centers[0]]);
            assert_eq!(a.grid.revealed, 9);
            assert_eq!(b.grid.revealed, 18);
            assert_eq!(b.vertices.len(), 32);
            assert_eq!(b.springs, [0; 9]);
            let mut stock = [b.wood, b.ore];
            for p in b.plots.values() {
                assert_eq!((p.until, p.discoverer, p.round), (0, 0, 0));
                for j in 0..2 {
                    stock[j] += u64::from(p.initial[j]);
                }
                water |= p.surface.water != 0 && p.initial == [0, 0];
                dry |= is_plain(p.elevation);
            }
            assert_eq!(stock, [WOOD, ORE]);
        }
        assert!(water && dry);
    }
}
