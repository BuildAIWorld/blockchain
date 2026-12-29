// A padded stride keeps even an outermost corner separate from the next row.
use crate::*;
const ROW: i64 = 1_048_579;
const SIDES: [i64; 4] = [-1, 1, -ROW, ROW];
type Point = (i32, i32); // decimetres and momentum
pub type Field = Store<u64, Point>;

pub(crate) fn keys((x, z): (i32, i32)) -> [u64; 4] {
    let k = i64::from(z) * ROW + i64::from(x);
    [k, k + 1, k + ROW, k + ROW + 1].map(|v| v as u64)
}
fn round(x: i32, n: i32) -> i32 {
    (2 * x + n).div_euclid(2 * n)
}
fn impulse(shock: i32) -> i32 {
    if (-126..126).contains(&shock) {
        shock / 17
    } else {
        shock
    }
}
impl Geography {
    #[cfg(test)]
    pub(crate) fn copy_anchor(&mut self, from: CoordinateKey, to: CoordinateKey) {
        let corners = self.corners(from);
        for (k, v) in keys(coords(to).unwrap()).into_iter().zip(corners) {
            self.vertices.insert(k, v);
        }
        self.plots.insert(to, self.plots[&from].clone());
    }
    pub(crate) fn corners(&self, cell: CoordinateKey) -> [Point; 4] {
        self.corners_at(coords(cell).unwrap())
    }
    pub(crate) fn corners_at(&self, point: (i32, i32)) -> [Point; 4] {
        keys(point).map(|k| self.vertices[&k])
    }
    // Only genesis slots have an empty boundary. Reuse the expansion impulse.
    pub(crate) fn start_field(&mut self, cell: CoordinateKey, r: &[u8; 32]) {
        let base = (i32::from(u16::from_le_bytes([r[0], r[1]])) * 4801 >> 16) - 600;
        for (i, k) in keys(to_point(cell)).into_iter().enumerate() {
            let trend = impulse(i32::from(r[4 + i]) - 128).clamp(-115, 115);
            assert!(
                self.vertices
                    .insert(k, ((base + trend).clamp(-600, 4200), trend))
                    .is_none()
            );
        }
    }
    // Read old anchors once. New points see their peers only after an entire
    // layer/pass has finished. No coordinate outside the awards is materialized.
    pub(crate) fn extend(&mut self, cells: impl Iterator<Item = (CoordinateKey, [u8; 32])>) {
        let mut index = Vec::<(u64, usize)>::new();
        let mut pending = Vec::new();
        for (id, r) in cells {
            for (i, k) in keys(coords(id).unwrap()).into_iter().enumerate() {
                if !self.vertices.contains_key(&k)
                    && let Err(slot) = index.binary_search_by_key(&k, |p| p.0)
                {
                    index.insert(slot, (k, pending.len()));
                    pending.push((k, i32::from(r[4 + i]) - 128, i32::from(r[8 + i]) - 128));
                }
            }
        }
        let n = pending.len();
        let mut points = vec![None; n + 1]; // n denotes a missing or already accumulated neighbor.
        let mut adjacent = Vec::with_capacity(n);
        for &(k, _, _) in &pending {
            let mut h = 0;
            let mut drift = 0;
            let mut count = 0;
            let links = SIDES.map(|d| {
                let neighbor = k.wrapping_add_signed(d);
                if let Some(&(a, b)) = self.vertices.get(&neighbor) {
                    h += a;
                    drift += b;
                    count += 1;
                    n
                } else {
                    index
                        .binary_search_by_key(&neighbor, |p| p.0)
                        .map(|i| index[i].1)
                        .unwrap_or(n)
                }
            });
            adjacent.push((links, h, drift, count));
        }
        let mut free: Vec<_> = (0..n).collect();
        let mut work = 0;
        let mut layer = Vec::new();
        let mut updated = Vec::new();
        while !free.is_empty() {
            work += free.len();
            assert!(work <= 16384);
            layer.clear();
            free.retain(|&i| {
                let (links, mut h, mut drift, mut count) = adjacent[i];
                for j in links {
                    if let Some((a, b)) = points[j] {
                        h += a;
                        drift += b;
                        count += 1;
                    }
                }
                if count == 0 {
                    return true;
                }
                layer.push((i, h / count, drift / count));
                false
            });
            assert!(!layer.is_empty());
            for &(i, base, prior) in &layer {
                let shock = pending[i].1;
                let impulse = impulse(shock);
                let trend = (prior * 8 / 10 + impulse).clamp(-115, 115);
                points[i] = Some((base + trend, trend));
            }
            for pass in 0..2 {
                updated.clear();
                for &(i, base, prior) in &layer {
                    let (a, b) = points[i].unwrap();
                    let (mut h, mut drift, mut count) = (a * 2, b * 2, 2);
                    for j in adjacent[i].0 {
                        if let Some((a, b)) = points[j] {
                            h += a;
                            drift += b;
                            count += 1;
                        }
                    }
                    if count == 2 && pass == 0 {
                        h = base * 2 + round((h - base * 2) * 62, 100);
                        drift = prior * 2 + round((drift - prior * 2) * 62, 100);
                    }
                    let target = round(h, count);
                    let correction = if pass == 1 {
                        (41 - target) / 19 + pending[i].2 / 48
                    } else {
                        0
                    };
                    updated.push(((target + correction).clamp(-600, 4200), round(drift, count)));
                }
                for (&(i, _, _), &point) in layer.iter().zip(&updated) {
                    points[i] = Some(point);
                }
            }
        }
        for ((key, _, _), point) in pending.into_iter().zip(points) {
            assert!(self.vertices.insert(key, point.unwrap()).is_none());
        }
    }
}
