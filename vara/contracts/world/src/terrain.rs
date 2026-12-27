use crate::*;
#[cfg(test)]
#[path = "reference_v3.rs"]
mod reference;
#[cfg(test)]
use reference::sample;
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

impl Geography {
    pub(crate) fn visible_surface(&self, plot: Id) -> Option<(Surface, &Plot)> {
        let p = self.plots.get(&plot)?;
        Some((p.surface, p))
    }

    #[cfg(test)]
    pub(crate) fn reveal(&mut self, id: Id, owner: u64, noise: [u8; 32], round: u32) -> Plot {
        self.extend(core::iter::once((id, noise)));
        self.issue(id, owner, noise, round)
    }

    pub(crate) fn issue(&mut self, id: Id, owner: u64, noise: [u8; 32], round: u32) -> Plot {
        assert!(!self.plots.contains_key(&id));
        let (x, z) = coords(id).unwrap();
        let (surface, habitat, flow) =
            self.form(x, z, self.corners(id).map(|p| p.0), &noise, round == 0);
        let elevation = surface.class();
        let [wood, ore] = surface.stock(noise, round == 0);
        let wood = u64::from(wood).min(self.wood) as u32;
        let ore = u64::from(ore).min(self.ore) as u32;
        self.wood -= u64::from(wood);
        self.ore -= u64::from(ore);
        self.grid.record(id);
        self.atlas.mark(x, z);
        self.habitable += is_plain(elevation) as u64;
        Plot {
            surface,
            habitat,
            flow,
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
    pub fn habitat(&self, plot: u64) -> Option<(u8, u8, i16)> {
        Some(self.0.state.borrow().plots.get(&plot)?.habitat)
    }
    #[export]
    pub fn watershed(&self, plot: u64) -> Option<([i8; 4], u8, Option<i16>, Option<(u8, i16)>)> {
        let s = self.0.state.borrow();
        let (kind, level, out) = s.plots.get(&plot)?.flow;
        Some((s.corners(plot).map(|p| p.1 as i8), kind, level, out))
    }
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
    fn origins_are_public_plain_and_the_only_initial_surfaces() {
        for i in 0..32 {
            let w = Geography::create([i; 32]);
            assert_eq!(w.plots.len(), 108);
            assert!(
                w.plots
                    .values()
                    .all(|p| p.sale && is_plain(p.elevation) && p.surface.water == 0)
            );
            for c in &w.centers {
                assert!(w.visible_surface(c + 2).is_none());
            }
        }
    }
}
