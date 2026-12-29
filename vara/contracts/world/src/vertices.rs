// A padded stride keeps even an outermost corner separate from the next row.
use crate::*;
const ROW: i64 = 1_048_579;
const SIDES: [i64; 4] = [-1, 1, -ROW, ROW];
type Point = (i32, i32); // decimetres and momentum
pub type Field = BTreeMap<i64, Point>;

pub(crate) fn keys((x, z): (i32, i32)) -> [i64; 4] {
    let k = i64::from(z) * ROW + i64::from(x);
    [k, k + 1, k + ROW, k + ROW + 1]
}
fn round(x: i32, n: i32) -> i32 {
    (2 * x + n).div_euclid(2 * n)
}
impl Geography {
    #[cfg(test)]
    pub(crate) fn copy_anchor(&mut self, from: CoordinateKey, to: CoordinateKey) {
        let corners = self.corners(from);
        self.vertices
            .extend(keys(coords(to).unwrap()).into_iter().zip(corners));
        self.plots.insert(to, self.plots[&from].clone());
    }
    pub(crate) fn corners(&self, cell: CoordinateKey) -> [Point; 4] {
        self.corners_at(coords(cell).unwrap())
    }
    pub(crate) fn corners_at(&self, point: (i32, i32)) -> [Point; 4] {
        keys(point).map(|k| self.vertices[&k])
    }
    pub(crate) fn origin_corners(&mut self, cell: CoordinateKey, r: &[u8; 32]) {
        for (i, k) in keys(coords(cell).unwrap()).into_iter().enumerate() {
            self.vertices
                .entry(k)
                .or_insert((24 + i32::from(r[7 + i]) / 40, 0));
        }
    }

    // Read old anchors once. New points see their peers only after an entire
    // layer/pass has finished. No coordinate outside the awards is materialized.
    pub(crate) fn extend(&mut self, cells: impl Iterator<Item = (CoordinateKey, [u8; 32])>) {
        let mut index = BTreeMap::new();
        let mut pending = Vec::new();
        for (id, r) in cells {
            for (i, k) in keys(coords(id).unwrap()).into_iter().enumerate() {
                if !self.vertices.contains_key(&k)
                    && let collections::btree_map::Entry::Vacant(slot) = index.entry(k)
                {
                    slot.insert(pending.len());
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
                let neighbor = k + d;
                if let Some(&(a, b)) = self.vertices.get(&neighbor) {
                    h += a;
                    drift += b;
                    count += 1;
                    n
                } else {
                    index.get(&neighbor).copied().unwrap_or(n)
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
                let impulse = if (-126..126).contains(&shock) {
                    shock / 17
                } else {
                    shock
                };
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
