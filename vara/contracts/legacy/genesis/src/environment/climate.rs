// Read-only DEV weather. The public atmosphere never samples the geological
// seed. A local observation is made only against the ledger at the queried head.
use super::field::field;
use crate::*;

const VERSION: u16 = 1;
const SLOT_MS: u64 = 7_200_000;
const HISTORY: u32 = 48;
const FULL: i32 = 10_000;
const AIR: u32 = 9; // 512 plots
const CLOUD: u32 = 6; // 64 plots

#[derive(Clone, Copy)]
struct Site {
    x: i32,
    z: i32,
    lat: i32,
    lon: i32,
    height: i32,
    slope: i32,
    aspect: i32,
    water: u8,
    coastal: bool,
    trees: i32,
}
impl Site {
    fn at(x: i32, z: i32) -> Self {
        let (lat, lon) = solar::position(x, z);
        Self {
            x,
            z,
            lat,
            lon,
            height: 0,
            slope: 0,
            aspect: 0,
            water: 0,
            coastal: false,
            trees: 0,
        }
    }
    fn local(x: i32, z: i32, surface: terrain::Surface, wood: u32) -> Self {
        let terrain::Surface {
            corners,
            height,
            relief,
            water,
            shore,
            ..
        } = surface;
        let mut site = Self::at(x, z);
        site.height = height;
        site.slope = relief;
        site.water = water;
        site.coastal = shore;
        let exposure = (corners[0] + corners[1] - corners[2] - corners[3]).clamp(-40, 40);
        site.aspect = exposure * site.lat.signum() / 4;
        site.trees = (wood.min(20) * 500) as i32;
        site
    }
    fn mean(self) -> i32 {
        let lat = self.lat.abs() / 1000;
        280 - lat * 14 / 10000
            - (i64::from(lat) * i64::from(lat) / 12_000_000) as i32
            - self.height.max(0) * 6 / 1000
    }
    fn band(self) -> u8 {
        match self.mean() {
            ..=-100 => 0,
            -99..=0 => 1,
            1..=140 => 2,
            141..=220 => 3,
            _ => 4,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Weather {
    temp: i32,
    cloud: i32,
    wet: i32,
    precip: i32,
    wind: i32,
    flags: u8,
}
impl Weather {
    fn code(self) -> u8 {
        if self.precip != 0 {
            match self.temp {
                ..=-10 => 5,
                -9..=19 => 4,
                _ => 3,
            }
        } else if self.cloud >= 6000 {
            2
        } else if self.cloud >= 3500 {
            1
        } else {
            0
        }
    }
    fn values(self) -> (i16, u8, u16, u16, u16, i16, u8) {
        (
            self.temp as i16,
            self.code(),
            self.cloud as u16,
            self.wet as u16,
            self.precip as u16,
            self.wind as i16,
            self.flags,
        )
    }
}

// Use a public, versioned seed in DEV. This simulation is predictable and
// cannot be used as settlement randomness. Wind transports both fields across
// fixed world coordinates, so neither chunk borders nor slot edges redraw a map.
fn air(seed: u32, s: Site, slot: u32) -> Weather {
    let ms = u64::from(slot) * SLOT_MS;
    let (_, _, declination) = solar::orbit(ms);
    let year_wave = (declination / 400) as i32;
    let lat = s.lat / 100_000;
    let regional = field(seed ^ 1, s.x, s.z, AIR + 1);
    let t = slot as i32;
    // One slot moves a pressure system 21 plots and fine cloud 11 plots.
    let pressure = field(seed ^ 2, s.x - 21 * t, s.z + 7 * t, AIR);
    let cells = field(seed ^ 3, s.x - 11 * t, s.z - 5 * t, CLOUD);
    let wind = field(seed ^ 4, s.x - 19 * t, s.z + 9 * t, AIR);
    let local = i64::from(solar::local_ms(ms, s.lon));
    let daily = (solar::sin(local / 240 - 120_000) / 1000) as i32;
    // Temperature in tenths of a degree. Seasonal amplitude goes continuously
    // through zero at the equator. The daily cycle weakens near the poles.
    let damping = if s.water != 0 {
        5
    } else if s.coastal {
        7
    } else {
        10
    };
    let season = year_wave * lat * 3 / 10_000;
    let diurnal = daily * (90 - lat.abs() / 10) / 1000;
    let temp = s.mean() + (season + diurnal) * damping / 10 + pressure / 17 + s.aspect;
    // Regional monsoon phase crosses the year boundary continuously.
    let phase = (ms % solar::YEAR_MS) * 360_000 / solar::YEAR_MS;
    let angle = phase as i64 - 45_000 + i64::from(regional) * 55;
    let wave = solar::sin(angle) as i32;
    // Blend to two wet seasons near the equator, without a hemisphere seam.
    let equatorial = solar::sin(2 * angle) as i32;
    let weight = lat.clamp(-100, 100);
    let wet = 5000 + (wave * weight + equatorial * (100 - weight.abs())) / 20000;
    let cloud = (4200 + regional + (wet - 5000) / 3 - pressure * 3
        + cells * 4
        + if s.coastal { 400 } else { 0 })
    .clamp(0, FULL);
    let precip = ((cloud - 6700) * 3).max(0);
    let fog = cloud > 6000 && wind.abs() < 150 && daily < 0;
    let storm = precip > 6500 && temp > 150;
    let flags = u8::from(fog) | (u8::from(storm) << 1) | (u8::from(wind.abs() > 700) << 2);
    Weather {
        temp,
        cloud,
        wet,
        precip,
        wind,
        flags,
    }
}

#[derive(Default, Debug, PartialEq, Eq)]
struct Cover {
    ground: i32,
    crown: i32,
    moisture: i32,
    frost: i32,
    ice: i32,
    water_temp: i32,
}
impl Cover {
    fn advance(&mut self, s: Site, w: Weather) {
        let solid = w.precip * (20 - w.temp).clamp(0, 30) / 30;
        let rain = w.precip - solid;
        let thaw = w.temp.max(0);
        let cold = (-w.temp).max(0);
        if s.water != 0 {
            // Thermal inertia and different exposure for sea, lake and river.
            let (threshold, rate) = match s.water {
                2 => (0, 6),
                3 => (15, 3),
                1 if s.height >= -100 || s.coastal => (25, 2),
                _ => (45, 1),
            };
            let inertia = if s.water == 1 { 8 } else { 4 };
            self.water_temp += (w.temp - self.water_temp) / inertia;
            let chill = -self.water_temp - threshold;
            self.ice = (self.ice + chill.clamp(0, 180) * rate
                - (-chill).max(0) * 2
                - self.water_temp.max(0) * 6
                - w.wind.abs() / 50)
                .clamp(0, FULL);
            if self.ice < 1000 {
                self.ground = 0;
            } else {
                self.ground = (self.ground + solid / 5 - thaw * 6 - rain / 12).clamp(0, self.ice);
            }
            return;
        }
        let intercepted = solid * s.trees / 20_000;
        let retained = (solid - intercepted) * (100 - s.slope.min(85)) / 100;
        self.crown =
            (self.crown + intercepted / 3 - thaw * 10 - 50 - w.wind.abs() / 10).clamp(0, s.trees);
        let before = self.ground;
        self.ground = (before + retained / 5 - thaw * 5 - rain / 15).clamp(0, FULL);
        let melt = (before - self.ground).max(0);
        self.moisture = (self.moisture + rain / 2 + melt - 100 - thaw * 2).clamp(0, FULL);
        let freeze = (cold * 3).min(self.moisture);
        self.moisture -= freeze;
        self.frost = (self.frost + freeze - thaw * 10 - 20).clamp(0, FULL);
    }
    fn values(&self) -> [u16; 5] {
        [self.ground, self.crown, self.moisture, self.frost, self.ice].map(|v| v as u16)
    }
}

fn sample(seed: u32, site: Site, slot: u32) -> (Weather, Cover) {
    let mut cover = Cover::default();
    let mut current = Weather::default();
    for period in slot.saturating_sub(HISTORY - 1)..=slot {
        current = air(seed, site, period);
        cover.advance(site, current);
    }
    (current, cover)
}

fn period(since: u32, h: u32, now: u32) -> Option<u32> {
    Some((solar::elapsed_ms(since, h, now)? / SLOT_MS) as u32)
}

pub struct WorldClimate<'a>(pub(crate) &'a Genesis);
impl WorldClimate<'_> {
    fn seed(&self) -> u32 {
        let digest = Blake2s256::digest((b"Vara/DEV/weather", VERSION, self.0.world).encode());
        u32::from_le_bytes(digest[..4].try_into().unwrap())
    }
}

#[service]
impl WorldClimate<'_> {
    #[export]
    pub fn climate_manifest(&self) -> (u16, u32, u32, u32, u32, u16, u16) {
        (
            VERSION,
            self.0.binding.status().3,
            self.seed(),
            SLOT_MS as u32,
            HISTORY,
            1 << CLOUD,
            1 << AIR,
        )
    }
    #[export]
    pub fn regional_weather(
        &self,
        plot: u64,
        height: Option<u32>,
    ) -> Option<(u32, u32, (i16, u8, u16, u16, u16, i16, u8))> {
        let now = exec::block_height();
        let h = height.unwrap_or(now);
        let slot = period(self.0.binding.status().3, h, now)?;
        let (x, z) = coords(plot)?;
        Some((h, slot, air(self.seed(), Site::at(x, z), slot).values()))
    }
    #[export]
    pub fn environment_at(
        &self,
        plot: u64,
    ) -> Option<(
        u32,
        u32,
        u8,
        i16,
        (i16, u8, u16, u16, u16, i16, u8),
        [u16; 5],
    )> {
        // Query the finalized state at the requested block hash. A past height
        // with today's revealed plots or tree counts would leak or falsify history.
        let h = exec::block_height();
        let slot = period(self.0.binding.status().3, h, h)?;
        let (x, z) = coords(plot)?;
        let ledger = self.0.state.borrow();
        let (surface, p) = ledger.visible_surface(plot)?;
        let site = Site::local(x, z, surface, p.wood);
        let (weather, cover) = sample(self.seed(), site, slot);
        Some((
            h,
            slot,
            site.band(),
            site.mean() as i16,
            weather.values(),
            cover.values(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absolute_slot_and_clocks() {
        assert_eq!(period(0, 1, 1), None);
        assert_eq!(period(10, 9, 15), None);
        assert_eq!(period(10, 16, 15), None);
        let slot = |h| period(10, 10 + h, u32::MAX).unwrap();
        assert_eq!(
            [
                slot(0),
                slot(46),
                slot(47),
                slot(93),
                slot(94),
                slot(140),
                slot(560)
            ],
            [0, 0, 1, 1, 2, 3, 12]
        );
        assert_eq!(slot(204_536), 4382);
        for n in 1..=5000 {
            assert_eq!(slot(560 * n), 12 * n);
        }
    }

    #[test]
    fn altitude_latitude_seasons_and_sea_moderation() {
        let north = Site::at(0, 0);
        let equator = Site::at(0, 81920);
        let arctic = Site::at(0, -81920);
        assert!(arctic.mean() < north.mean() && north.mean() < equator.mean());
        let peak = Site {
            height: 10000,
            ..north
        };
        assert_eq!(north.mean() - peak.mean(), 60);
        let sea = Site { water: 1, ..north };
        let summer = solar::STARTS[1] / SLOT_MS;
        let winter = solar::STARTS[3] / SLOT_MS;
        let total = |site, start: u64| {
            (start..start + 120)
                .map(|t| air(13, site, t as u32).temp)
                .sum::<i32>()
        };
        let amplitude = |s| total(s, summer) - total(s, winter);
        assert!(amplitude(north) > amplitude(sea) && amplitude(sea) > 0);
        assert!(amplitude(Site::at(0, 102400)) < 0);
        let mut w = Weather {
            temp: 50,
            precip: 2000,
            ..Weather::default()
        };
        for (delta, expected) in [(0, 3), (30, 3), (31, 4), (59, 4), (60, 5)] {
            w.temp = 50 - delta;
            assert_eq!(w.code(), expected);
        }
    }

    #[test]
    fn wet_seasons_are_continuous_and_allow_dry_spells() {
        for z in [0, 81920, 102400] {
            let site = Site::at(0, z);
            let mut counts = [[0; 2]; 2];
            let mut prev = air(1, site, 0);
            for t in 1..9000 {
                let w = air(1, site, t);
                assert!((w.wet - prev.wet).abs() < 30);
                prev = w;
                if w.wet < 2500 || w.wet > 7500 {
                    counts[usize::from(w.wet > 7500)][usize::from(w.precip > 0)] += 1;
                }
            }
            let [[dry, rain], [clear, wet]] = counts;
            assert!(clear > 0 && wet * dry > rain * clear, "{z}: {counts:?}");
        }
    }

    #[test]
    fn continuous_clouds_across_storage_seams_and_long_replay() {
        let max = period(1, u32::MAX, u32::MAX).unwrap();
        for x in [-524287, -81920, -1024, -128, -64, 0, 64, 128, 1024, 524287] {
            let site = Site::at(x, x);
            for slot in [0, 1, 47, 48, 4383, max] {
                let a = sample(99, site, slot);
                let b = air(99, Site::at(x - 1, x), slot);
                assert!((a.0.cloud - b.cloud).abs() < 180);
                assert!((a.0.temp - b.temp).abs() < 4);
                assert!(a.1.values().iter().all(|n| *n <= 10000));
                let _ = sample(101, Site::at(-1, 999), 1);
                assert_eq!(sample(99, site, slot), a);
                let mut last = Cover::default();
                for t in slot.saturating_sub(47)..=slot {
                    last.advance(site, air(99, site, t));
                }
                assert_eq!(last, a.1);
            }
        }
    }

    #[test]
    fn snow_is_partitioned_and_disappears_after_warming() {
        let forest = Site {
            trees: 8000,
            ..Site::at(0, 0)
        };
        let bare = Site { trees: 0, ..forest };
        let mut under = Cover::default();
        let mut open = Cover::default();
        let snow = Weather {
            temp: -50,
            precip: 6000,
            ..Weather::default()
        };
        for _ in 0..5 {
            under.advance(forest, snow);
            open.advance(bare, snow);
        }
        assert!(
            under.crown > 0 && open.crown == 0 && open.ground > under.ground && under.ground > 0
        );
        under.advance(
            forest,
            Weather {
                temp: -1,
                ..Weather::default()
            },
        );
        assert!(under.ground > 0);
        let warm = Weather {
            temp: 180,
            ..Weather::default()
        };
        for _ in 0..12 {
            under.advance(forest, warm);
        }
        assert_eq!((under.ground, under.crown), (0, 0));
        under.advance(
            forest,
            Weather {
                temp: 20,
                precip: 5000,
                ..Weather::default()
            },
        );
        under.advance(
            forest,
            Weather {
                temp: -80,
                ..Weather::default()
            },
        );
        assert!(under.frost > 0 && under.ice == 0);
    }

    #[test]
    fn lake_river_bay_and_deep_sea_freeze_at_different_rates() {
        let cold = Weather {
            temp: -160,
            precip: 4000,
            ..Weather::default()
        };
        let warm = Weather {
            temp: 250,
            ..Weather::default()
        };
        let run = |water, height| {
            let site = Site {
                water,
                height,
                ..Site::at(0, -81920)
            };
            let mut c = Cover::default();
            c.advance(site, cold);
            assert_eq!(c.ground, 0);
            assert!(c.ice < 1000);
            for _ in 1..16 {
                c.advance(site, cold);
            }
            let ice = c.ice;
            assert!(c.ground <= ice && c.crown == 0 && c.frost == 0);
            for _ in 0..30 {
                c.advance(site, warm);
            }
            assert_eq!((c.ice, c.ground), (0, 0));
            ice
        };
        let levels = [run(2, 10), run(3, 10), run(1, -50), run(1, -120)];
        assert!(levels.windows(2).all(|w| w[0] > w[1]), "{levels:?}");
    }

    #[test]
    fn genesis_centres_see_all_weather_classes_across_sample_worlds() {
        let mut counts = [0usize; 6];
        let slots = solar::YEAR_MS.div_ceil(SLOT_MS) as u32;
        for seed in 0..16u32 {
            let m = Matrix::create(Blake2s256::digest(seed.to_le_bytes()).into());
            for &id in &m.centers {
                let (surface, plot) = m.visible_surface(id).unwrap();
                let (x, z) = coords(id).unwrap();
                let site = Site::local(x, z, surface, plot.wood);
                for t in 0..slots {
                    let w = air(seed, site, t);
                    counts[w.code() as usize] += 1;
                    assert!((0..=FULL).contains(&w.wet));
                    assert!((0..=FULL).contains(&w.precip));
                    assert!((-1024..=1023).contains(&w.wind));
                }
            }
        }
        assert!(counts.iter().all(|&n| n > 0), "{counts:?}");
        assert_eq!(counts.iter().sum::<usize>(), 16 * 12 * slots as usize);
    }

    #[test]
    fn origin_climate_survey() {
        let slots = solar::YEAR_MS.div_ceil(SLOT_MS) as u32;
        let (mut snow, mut wet, mut mild) = (0, 0, 0);
        let mut extremes = (i32::MAX, i32::MIN);
        for seed in 0..32u32 {
            let m = Matrix::create(Blake2s256::digest(seed.to_le_bytes()).into());
            for &id in &m.centers {
                let (s, p) = m.visible_surface(id).unwrap();
                let (x, z) = coords(id).unwrap();
                let site = Site::local(x, z, s, p.wood);
                let mut rain_slots = 0;
                let mut snowy = false;
                let mut mild_slots = 0;
                for t in 0..slots {
                    let w = air(seed, site, t);
                    extremes = (extremes.0.min(w.temp), extremes.1.max(w.temp));
                    rain_slots += u32::from(w.code() == 3);
                    mild_slots += u32::from((50..=250).contains(&w.temp));
                    if !snowy && w.precip > 0 && w.temp < 20 {
                        snowy = sample(seed, site, t).1.ground > 0;
                    }
                }
                snow += usize::from(snowy);
                wet += usize::from(rain_slots > 0);
                mild += usize::from(mild_slots * 2 >= slots);
            }
        }
        println!(
            "384 origins: snow {snow}, rain {wet}, mild for at least half the slots {mild}, extremes {extremes:?}"
        );
        assert!(snow > 0 && wet > 0 && mild > 0);
    }
    #[test]
    fn climate_is_read_only_and_uses_the_same_visibility_gate_as_surface() {
        let mut m = Matrix::create([14; 32]);
        let before = m.encode();
        for &id in &m.centers {
            let (surface, plot) = m.visible_surface(id).unwrap();
            let (x, z) = coords(id).unwrap();
            let site = Site::local(x, z, surface, plot.wood);
            let _ = sample(4, site, 3400);
            assert!(m.visible_surface(id + 2).is_none());
        }
        assert!(m.visible_surface(u64::MAX).is_none());
        assert_eq!(before, m.encode());
        m.plots.clear();
        assert!(m.visible_surface(m.centers[0]).is_none());
    }
}
