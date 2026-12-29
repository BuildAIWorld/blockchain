// Public geography and block time only. No plot state, discovery or weather inputs.
use super::*;

use solar::*;
const NORTH: u8 = 1;
const SOUTH: u8 = 2;
const EAST: u8 = 4;
const WEST: u8 = 8;
fn hemispheres(lat: i32, lon: i32) -> u8 {
    let ns = if lat > 0 {
        NORTH
    } else if lat < 0 {
        SOUTH
    } else {
        0
    };
    let ew = if lon > 0 {
        EAST
    } else if lon < 0 {
        WEST
    } else {
        0
    };
    ns | ew
}

const CLOCK_VERSION: u16 = 3;
const BLOCK_MS: u32 = 3_000;

// Solve sin(latitude) sin(declination) + cos(latitude) cos(declination)
// cos(hour angle) = 0 on the monotonic noon-to-midnight interval.
fn daylight(lat: i32, declination_sine: i64) -> u32 {
    if lat == 0 || declination_sine == 0 {
        return DAY_MS / 2;
    }
    let degrees = i64::from(lat) / 1000;
    let offset = sin(degrees) * declination_sine;
    let amplitude =
        sin(90_000 - degrees) * (SCALE * SCALE - declination_sine * declination_sine).isqrt();
    if offset >= amplitude {
        return DAY_MS;
    }
    if offset <= -amplitude {
        return 0;
    }
    let (mut lo, mut hi) = (0, 180_000);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if amplitude * sin(90_000 - mid) + offset * SCALE > 0 {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo as u32 * 480
}

fn sky(ms: u64, x: i32, z: i32) -> ((i32, i32, u8), u64, u8, u32, u32, bool) {
    let (lat, lon) = position(x, z);
    let (phase, north, declination) = orbit(ms);
    let season = if lat < 0 { (north + 2) % 4 } else { north };
    let local = local_ms(ms, lon);
    let light = daylight(lat, declination);
    let rise = (DAY_MS - light) / 2;
    (
        (lat, lon, hemispheres(lat, lon)),
        phase,
        season,
        local,
        light,
        (rise..rise + light).contains(&local),
    )
}

#[cfg(test)]
#[derive(Default)]
struct Proofs {
    since: u32,
    activation_timestamp_ms: u64,
}
#[cfg(test)]
impl Proofs {
    fn world_ms_at(&self, height: u32, now: u32) -> Option<u64> {
        elapsed_ms(self.since, height, now)
    }
}

pub struct WorldSky<'a>(pub(super) &'a Environment);
#[service]
impl WorldSky<'_> {
    #[export]
    pub fn environment_manifest(
        &self,
    ) -> (
        ([u8; 32], ActorId),
        u16,
        u8,
        i32,
        (u32, u64),
        (u32, u32, u64),
        u64,
        [u64; 4],
    ) {
        let r = self.0;

        (
            r.binding.manifest.identity(),
            CLOCK_VERSION,
            NORTH | SOUTH | EAST,
            EQUATOR_Z,
            r.binding.clock(),
            (BLOCK_MS, DAY_MS, YEAR_MS),
            0, // Equinox offset in world milliseconds.
            STARTS,
        )
    }

    #[export]
    pub fn sky_at(
        &self,
        plot: coordinates::Point,
        height: Option<u32>,
    ) -> Option<(u32, u64, (i32, i32, u8), u64, u8, u32, u32, bool)> {
        let now = exec::block_height();
        let h = height.unwrap_or(now);
        let ms = elapsed_ms(self.0.binding.clock().0, h, now)?;
        let (x, z) = coordinates::coords(coordinates::to_key(plot))?;
        let (pos, phase, season, local, light, day) = sky(ms, x, z);
        Some((h, ms, pos, phase, season, local, light, day))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accepted_heights_use_the_original_clock() {
        let mut p = Proofs::default();
        assert_eq!(p.world_ms_at(9, 9), None);
        p.since = 5;
        assert_eq!(p.world_ms_at(4, 7), None);
        assert_eq!(p.world_ms_at(8, 7), None);
        for stamp in [0, 1, 1_797_770_622_001, u64::MAX] {
            p.activation_timestamp_ms = stamp;
            assert_eq!(p.world_ms_at(5, 7), Some(0));
            assert_eq!(p.world_ms_at(6, 1000), Some(154_285));
            assert_eq!(p.world_ms_at(565, 565), Some(u64::from(DAY_MS)));
            assert_eq!(
                p.world_ms_at(u32::MAX, u32::MAX),
                Some(u64::from(u32::MAX - 5) * 86_400_000 / 560)
            );
        }
        assert_eq!(
            sky(0, 0, 0),
            (
                (40_000_000, 90_000_000, 5),
                0,
                0,
                21_600_000,
                43_200_000,
                true
            )
        );
    }

    #[test]
    fn accelerated_days_do_not_accumulate_rounding_or_repeat_at_daily_login() {
        let p = Proofs {
            since: 9,
            ..Default::default()
        };
        let at = |n: u32| p.world_ms_at(9 + n, u32::MAX).unwrap();
        assert_eq!(at(7), 1_080_000);
        assert_eq!(at(560 * 10000), 864_000_000_000);
        assert_eq!(at(28_800) - at(51 * 560), 37_028_571);
        let equator = |n| sky(at(n), 0, EQUATOR_Z);
        assert_ne!(equator(0).5, equator(280).5);
        assert_eq!(equator(0).3, equator(560).3);
        assert_eq!((0..560).filter(|&i| equator(i).5).count(), 280);
        for i in 1..=560 {
            assert!(matches!(at(i) - at(i - 1), 154_285 | 154_286));
        }
    }

    #[test]
    fn absolute_rows_and_hemispheres_survive_expansion() {
        for z in [
            -524288,
            -129,
            -128,
            0,
            127,
            128,
            EQUATOR_Z - 1,
            EQUATOR_Z,
            EQUATOR_Z + 1,
            524287,
        ] {
            for x in [-524288, -129, -128, 0, 127, 128, 524287] {
                assert_eq!(coordinates::coords(coordinates::id(x, z)), Some((x, z)));
                let (lat, lon) = position(x, z);
                assert_eq!(lat.signum(), (EQUATOR_Z - z).signum());
                assert!((15_000_000..165_000_000).contains(&lon));
                assert_eq!(
                    hemispheres(lat, lon),
                    if z < EQUATOR_Z {
                        5
                    } else if z > EQUATOR_Z {
                        6
                    } else {
                        4
                    }
                );
            }
        }
        assert_eq!(coordinates::coords(u64::MAX), None);
        assert_eq!(coordinates::coords(1u64 << 40), None);
        assert_eq!(position(0, 0), (40_000_000, 90_000_000));
        assert_eq!(hemispheres(-1, -1), SOUTH | WEST);
        assert_eq!(hemispheres(0, 0), 0);
    }

    #[test]
    fn season_boundaries_invert_south_and_repeat_without_day_rounding() {
        for (i, start) in STARTS.into_iter().enumerate() {
            let t = YEAR_MS + start;
            assert_eq!(orbit(t - 1).1, ((i + 3) % 4) as u8);
            assert_eq!(orbit(t).0, start);
            assert_eq!(orbit(t), orbit(t + YEAR_MS));
            assert_eq!(orbit(t), orbit(t - YEAR_MS));
            assert_eq!(sky(t, 0, EQUATOR_Z - 1).2, i as u8);
            assert_eq!(sky(t, 0, EQUATOR_Z).2, i as u8);
            assert_eq!(sky(t, 0, EQUATOR_Z + 1).2, ((i + 2) % 4) as u8);
        }
        assert_eq!(orbit(YEAR_MS - 1).0, YEAR_MS - 1);
        let p = Proofs {
            since: 1,
            ..Default::default()
        };
        let at = |elapsed: u32| orbit(p.world_ms_at(1 + elapsed, u32::MAX).unwrap());
        for (season, ms) in STARTS.into_iter().enumerate().skip(1) {
            let crossing = (ms * 560).div_ceil(86_400_000) as u32;
            assert_eq!(at(crossing - 1).1, season as u8 - 1);
            assert_eq!(at(crossing).1, season as u8);
        }
        // One tropical year is 204535.632 blocks. Keep the fractional part.
        assert_eq!(at(204_535).1, 3);
        assert_eq!(at(204_536).1, 0);
        assert_eq!(at(204_536).0, 56_777);
    }

    #[test]
    fn mean_solar_time_and_half_open_daylight() {
        // At longitude 90E local sunrise at the equator is 00:00 on the world clock.
        let t = u64::from(DAY_MS);
        let day = |dt| sky(dt, 0, EQUATOR_Z).5;
        assert!(!day(t - 1));
        assert!(day(t));
        assert!(day(t + 43_199_999));
        assert!(!day(t + 43_200_000));
        assert!(!sky(t, -1, EQUATOR_Z).5);
        assert!(sky(t, 1, EQUATOR_Z).5);
        assert_eq!(sky(t + 64_800_000, 0, EQUATOR_Z).3, 0);
    }

    #[test]
    fn solstices_polar_day_and_equatorial_symmetry() {
        let summer = STARTS[1];
        let winter = STARTS[3];
        let half = DAY_MS / 2;
        for t in [summer, winter] {
            assert_eq!(sky(t, 0, EQUATOR_Z).4, half);
        }
        for z in [-524288, -128, 0, 128, 524287] {
            assert_eq!(sky(0, 0, z).4, half);
            assert_eq!(sky(STARTS[2], 0, z).4, half);
        }
        assert_eq!(sky(summer, 0, -81920).4, DAY_MS);
        assert!(sky(summer, 0, -81920).5);
        assert_eq!(sky(winter, 0, -81920).4, 0);
        assert!(!sky(winter, 0, -81920).5);
        assert!(sky(summer, 0, 0).4 > half && sky(winter, 0, 0).4 < half);
        assert!(sky(summer, 0, 100000).4 < half && sky(winter, 0, 100000).4 > half);
        for d in 0..366 {
            let t = d * u64::from(DAY_MS);
            let mut last = sky(t, 0, -81920).4;
            for z in (-81920..102401).step_by(1024) {
                let length = sky(t, 0, z).4;
                assert!(length <= DAY_MS);
                if orbit(t).2 >= 0 {
                    assert!(last >= length)
                } else {
                    assert!(last <= length)
                }
                last = length;
            }
        }
    }
}
