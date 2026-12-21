// Shared v3 astronomy. All callers use Gear height relative to the same H0.
// v3 starts at the March equinox at world time zero, independent of wall time.
// 560 Gear blocks give a 28-minute day at the DEV target rate.
pub const BLOCKS_PER_DAY: u64 = 560;
pub const DAY_MS: u32 = 86_400_000;
pub const YEAR_MS: u64 = 31_556_926_080;
// Fixed seasonal boundaries relative to the reference March equinox.
pub const STARTS: [u64; 4] = [0, 8_012_280_000, 16_103_940_000, 23_868_240_000];
pub const EQUATOR_Z: i32 = 81_920;
pub const TILT: i64 = 23_400;
pub const SCALE: i64 = 1_000_000;

// Signed microdegrees keep the two rows immediately beside the equator distinct.
pub fn position(x: i32, z: i32) -> (i32, i32) {
    let lat = (i64::from(EQUATOR_Z - z) * SCALE).div_euclid(2048);
    let lon = 90 * SCALE + (i64::from(x) * 75 * SCALE).div_euclid(524_288);
    (lat.clamp(-10 * SCALE, 80 * SCALE) as i32, lon as i32)
}

// Bhaskara I, angle in millidegrees, result in millionths. The largest
// numerator is 16 * 90000^2 * 10^6, within i64 on both native and Wasm.
pub fn sin(angle: i64) -> i64 {
    let a = angle.rem_euclid(360_000);
    let x = a % 180_000;
    let p = x * (180_000 - x);
    let value = 16 * p * SCALE / (162_000_000_000 - 4 * p);
    if a >= 180_000 { -value } else { value }
}

pub fn orbit(ms: u64) -> (u64, u8, i64) {
    let phase = ms % YEAR_MS;
    let quarter = STARTS.partition_point(|&start| start <= phase) - 1;
    let start = STARTS[quarter];
    let end = STARTS.get(quarter + 1).copied().unwrap_or(YEAR_MS);
    let angle = quarter as i64 * 90_000 + ((phase - start) * 90_000 / (end - start)) as i64;
    (phase, quarter as u8, sin(TILT) * sin(angle) / SCALE)
}

pub fn elapsed_ms(start: u32, height: u32, now: u32) -> Option<u64> {
    if start == 0 || height > now {
        return None;
    }
    Some(u64::from(height.checked_sub(start)?) * u64::from(DAY_MS) / BLOCKS_PER_DAY)
}

pub fn local_ms(ms: u64, lon: i32) -> u32 {
    let local = (ms % u64::from(DAY_MS)) as i64 + (i64::from(lon) * 240).div_euclid(1000);
    local.rem_euclid(i64::from(DAY_MS)) as u32
}
