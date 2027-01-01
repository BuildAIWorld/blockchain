// The only persistent geographic rows in World are unacknowledged commits
// and the anchors for a single active draw. A region's address comes from
// Gear creation, never from a transaction parameter.
use crate::*;
use region::*;
use terrain::Surface;
type Digest32 = [u8; 32];
type Rows = Vec<(CoordinateKey, Row)>;
use partition_code::CODE;
// Self calls use the Partitions interface, independent of the child Storage headers.
const FLUSH_REGION: [u8; 16] = 0x474d011090f25242bace46e201000000u128.to_be_bytes();
const SEAL_ROUND: [u8; 16] = 0x474d011090f25242bace46e200000000u128.to_be_bytes();
const PUT: [u8; 16] = 0x474d01103c5d448f0107218b04000000u128.to_be_bytes();
const READ: [u8; 16] = 0x474d01103c5d448f0107218b01000000u128.to_be_bytes();
const ARCHIVE: [u8; 16] = 0x474d01103c5d448f0107218b00000000u128.to_be_bytes();

#[derive(Default)]
pub(crate) struct Directory {
    actors: Store<u64, ActorId>,
    pub pending: Vec<CoordinateKey>,
    head: Digest32,
    // One sum per region row, with 1024 weights only for populated rows.
    counts: Vec<(u32, Vec<u32>)>,
}
impl Directory {
    pub(crate) fn record(&mut self, key: CoordinateKey) {
        let n = (region(key).unwrap() - 1) as usize;
        if self.counts.is_empty() {
            self.counts.resize_with(1024, Default::default);
        }
        let (sum, row) = &mut self.counts[n >> 10];
        if row.is_empty() {
            row.resize(1024, 0);
        }
        row[n & 1023] += 1;
        *sum += 1;
    }
    pub(crate) fn locate(&self, mut offset: u32) -> Option<(u32, u32)> {
        for (y, (total, row)) in self.counts.iter().enumerate() {
            if offset < *total {
                for (x, &count) in row.iter().enumerate() {
                    if offset < count {
                        return Some(((y * 1024 + x + 1) as u32, offset));
                    }
                    offset -= count;
                }
                return None;
            }
            offset -= total;
        }
        None
    }
}

#[test]
fn offsets_weight_geographic_regions_by_revealed_area() {
    let mut d = Directory::default();
    assert_eq!(d.locate(0), None);
    let mut points = [id(0, 1), id(-1, 1), id(0, -1), id(524287, 524287),
        id(-524288, -524288), id(0, 0), id(800, 0)];
    for &k in &points {
        d.record(k);
    }
    points.sort_by_key(|&k| (region(k), k));
    for (i, &k) in points.iter().enumerate() {
        let local = points[..i].iter().filter(|&&p| region(p) == region(k)).count();
        assert_eq!(d.locate(i as u32), Some((region(k).unwrap(), local as u32)));
    }
    assert_eq!(d.locate(points.len() as u32), None);
}

// Fixed width SCALE. The terrain bounds are [-600,4200] dm, momentum
// [-115,115], initial deposits <=33 wood and <=20 ore.
type Packed = (
    (u64, u32, u32, [u8; 2], i8),
    ([i16; 4], [i8; 4], u8, i16, i16),
    (u8, u8, i16),
    (u8, i16, u8, i16),
);
impl Geography {
    pub fn stage(&mut self, round: u32) {
        self.regions.pending = self
            .plots
            .iter()
            .filter(|(_, p)| p.round == round)
            .map(|(&k, _)| k)
            .collect();
        self.release_read();
    }
    // Best-effort fan-out after the decision. A failed send never discards
    // the committed rows. Anyone may retry Flush or Archive.
    pub fn dispatch_regions(&self) {
        let mut regions = Vec::new();
        for &k in &self.regions.pending {
            let r = region(k).unwrap();
            if !regions.contains(&r) {
                regions.push(r);
                let data = (FLUSH_REGION, r).encode();
                let _ = msg::send_bytes_with_gas(exec::program_id(), data, 35_000_000_000, 0);
            }
        }
        let data = (SEAL_ROUND, self.atlas.sealed + 1).encode();
        let _ = msg::send_bytes_with_gas(exec::program_id(), data, 35_000_000_000, 0);
    }
    fn pack(&self, key: CoordinateKey) -> Row {
        let p = &self.plots[&key];
        let g = p.surface;
        let (side, level) = p.flow.2.unwrap_or((255, 0));
        let packed: Packed = (
            (
                p.discoverer,
                p.until,
                p.round,
                p.initial.map(|v| u8::try_from(v).unwrap()),
                p.elevation,
            ),
            (
                g.corners.map(|v| i16::try_from(v).unwrap()),
                self.corners(key).map(|p| i8::try_from(p.1).unwrap()),
                g.water,
                g.forest as i16,
                g.vein as i16,
            ),
            p.habitat,
            (p.flow.0, p.flow.1.unwrap_or(i16::MIN), side, level),
        );
        let bytes = packed.encode();
        [
            bytes[..23].try_into().unwrap(),
            bytes[23..].try_into().unwrap(),
        ]
    }
    pub fn restore(&mut self, rows: Rows) {
        for (key, bytes) in rows {
            let (
                (discoverer, until, round, initial, elevation),
                (heights, trend, water, forest, vein),
                habitat,
                (kind, centre, side, level),
            ) = Packed::decode(&mut &bytes.as_flattened()[..]).expect("region");
            let corners = heights.map(i32::from);
            for (i, k) in vertices::keys(coords(key).unwrap()).into_iter().enumerate() {
                let point = (corners[i], i32::from(trend[i]));
                assert!(self.vertices.insert(k, point).is_none_or(|p| p == point));
            }
            let surface = Surface {
                corners,
                height: corners.iter().sum::<i32>() >> 2,
                relief: corners.iter().max().unwrap() - corners.iter().min().unwrap(),
                water,
                shore: corners.iter().any(|&h| (h > 0) == (water != 0)),
                forest: forest.into(),
                vein: vein.into(),
            };
            let flow = (
                kind,
                (centre != i16::MIN).then_some(centre),
                (side != 255).then_some((side, level)),
            );
            self.plots.insert(
                key,
                Plot {
                    surface,
                    habitat,
                    flow,
                    initial: initial.map(u32::from),
                    until,
                    discoverer,
                    elevation,
                    round,
                },
            );
        }
    }
    // Evict temporary route rows. Registered boundaries are pinned until
    // expiry or settlement, even when a later player loses admission.
    pub fn release_read(&mut self) {
        let mut keep = self.regions.pending.clone();
        for ids in self.pending.values() {
            halo(&mut keep, ids)
        }
        keep.sort_unstable();
        keep.dedup();
        let mut rows = vec![];
        for k in keep {
            if self.plots.contains_key(&k) {
                rows.push((k, self.pack(k)))
            }
        }
        self.plots.clear();
        self.vertices.clear();
        self.restore(rows);
    }
}

pub fn halo(keys: &mut Vec<CoordinateKey>, targets: &[CoordinateKey]) {
    for &key in targets {
        if let Some((x, z)) = coords(key) {
            for dz in -2..=2 {
                for dx in -2..=2 {
                    let k = id(x + dx, z + dz);
                    if k != CoordinateKey::MAX {
                        keys.push(k)
                    }
                }
            }
        }
    }
}
pub fn path(start: CoordinateKey, route: Option<&mobility::Route>) -> Vec<CoordinateKey> {
    let mut keys = vec![start];
    if let Some((steps, bytes)) = route {
        let mut k = start;
        for i in 0..usize::from(*steps).min(bytes.len() * 4) {
            let d = (bytes[i / 4] >> (2 * (i % 4))) & 3;
            let Some(next) = neighbors(k).nth(d as usize) else {
                break;
            };
            keys.push(next);
            k = next;
        }
    }
    keys
}
impl World {
    pub(crate) async fn load(&self, mut keys: Vec<CoordinateKey>) -> Option<Rows> {
        keys.sort_unstable_by_key(|&k| (region(k), k));
        keys.dedup();
        let mut all = vec![];
        for ids in keys.chunk_by(|a, b| region(*a) == region(*b)) {
            let Some(r) = region(ids[0]) else { continue };
            let actor = {
                let s = self.state.borrow();
                for &k in ids {
                    if s.regions.pending.contains(&k) {
                        all.push((k, s.pack(k)))
                    }
                }
                s.regions.actors.get(&u64::from(r)).copied()
            };
            if let Some(actor) = actor {
                for batch in ids.chunks(512) {
                    let rows: Option<Vec<(Point, Row)>> =
                        calls::ask(actor, READ, 1, to_points(batch)).await?;
                    all.extend(rows?.into_iter().map(|(p, row)| (to_key(p), row)));
                }
            }
        }
        Some(all)
    }
    fn actor(&self, r: u32) -> Option<ActorId> {
        let mut s = self.state.borrow_mut();
        if let Some(&a) = s.regions.actors.get(&u64::from(r)) {
            return Some(a);
        }
        if !s.can_create() {
            return None;
        }
        let origin = self.binding.manifest.salt;
        let head = if r >= HISTORY {
            s.regions.head
        } else {
            [0; 32]
        };
        let init = (
            0x474d0110000000000000000000000000u128.to_be_bytes(),
            r,
            origin,
            head,
        )
            .encode();
        let (_, a) = ::gstd::prog::create_program_bytes_with_gas(
            CODE.into(),
            (origin, r).encode(),
            init,
            10_000_000_000,
            0,
        )
        .ok()?;
        s.regions.actors.insert(u64::from(r), a);
        Some(a)
    }
}

pub struct Partitions<'a>(pub(crate) &'a World);
#[service]
impl Partitions<'_> {
    #[export]
    pub fn manifest(&self) -> (u16, Digest32, Vec<Point>, u32, u32, u32, Digest32) {
        let s = self.0.state.borrow();
        (
            45,
            CODE,
            to_points(&s.regions.pending),
            s.plots.len() as u32,
            s.vertices.len() as u32,
            s.atlas.sealed,
            s.regions.head,
        )
    }
    #[export]
    pub fn route(&self, scope: u32) -> Option<ActorId> {
        self.0
            .state
            .borrow()
            .regions
            .actors
            .get(&u64::from(scope))
            .copied()
    }
    #[export]
    pub async fn flush(&mut self, scope: u32) -> bool {
        require_zero_value();
        if !self.0.binding.active() || scope > REGIONS {
            return false;
        }
        let (rows, delivery) = {
            let s = self.0.state.borrow();
            let ids: Vec<_> = s
                .regions
                .pending
                .iter()
                .filter(|&&k| region(k) == Some(scope))
                .take(if s.round == 0 { DELIVERY_ROWS } else { 64 })
                .copied()
                .collect();
            let rows: Rows = ids.iter().map(|&k| (k, s.pack(k))).collect();
            let delivery = if s.round == 0 { Some(s.issued()) } else { None };
            (rows, delivery)
        };
        if rows.is_empty() {
            return false;
        }
        let Some(actor) = self.0.actor(scope) else {
            return false;
        };
        if calls::ask::<_, bool>(actor, PUT, 1, &rows).await != Some(true) {
            return false;
        }
        if let Some(parcels) = delivery
            && calls::ask::<_, bool>(
                self.0.binding.manifest.peers[manifest::LAND],
                delivery_stock::ACCEPT,
                2,
                parcels,
            )
            .await
                != Some(true)
        {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        s.regions
            .pending
            .retain(|k| rows.binary_search_by_key(k, |r| r.0).is_err());
        if s.regions.pending.is_empty() {
            if s.round == 0 {
                s.round = 1;
            }
            s.release_read()
        }
        true
    }

    #[export]
    pub async fn archive(&mut self, round: u32) -> bool {
        require_zero_value();
        let (data, prior) = {
            let s = self.0.state.borrow();
            if !self.0.binding.active()
                || round == 0
                || round >= s.round
                || round - 1 != s.atlas.sealed
            {
                return false;
            }
            let Some(j) = s.atlas.journal(round) else {
                return false;
            };
            let Some(sample) = s.sample_at(round) else {
                return false;
            };
            let orders: Vec<_> =
                j.3.iter()
                    .map(|&(_, payer, nonce)| {
                        let key = (payer, nonce);
                        (&s.funds.orders[&key].terms, &s.receipts[&key])
                    })
                    .collect();
            (
                (self.0.binding.manifest.salt, round, j, sample, orders).encode(),
                s.regions.head,
            )
        };
        let scope = HISTORY | ((round - 1) / SEGMENT);
        let Some(actor) = self.0.actor(scope) else {
            return false;
        };
        let expected: Digest32 = Blake2s256::digest((prior, round, &data).encode()).into();
        if calls::ask::<_, Option<Digest32>>(actor, ARCHIVE, 1, (round, data)).await
            != Some(Some(expected))
        {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        if s.atlas.sealed != round - 1 {
            return false;
        }
        let sealed = s.atlas.rounds.remove(0);
        for (_, payer, nonce) in sealed.3 {
            s.compact_later((payer, nonce), None);
        }
        s.samples.retain(|r| r.0 != round);
        s.atlas.sealed = round;
        s.regions.head = expected;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persisted_anchors_match_one_continuous_world_across_four_regions() {
        let mut reference = Geography::create([31; 32]);
        let mut actual = Geography::create([31; 32]);
        let mut cold = BTreeMap::new();
        actual.stage(0);
        for &k in &actual.regions.pending {
            cold.insert(k, actual.pack(k));
        }
        actual.regions.pending.clear();
        actual.release_read();
        let (x, z) = coords(reference.centers[1]).unwrap();
        let mut targets = Vec::new();
        for a in x + 2..=2 {
            targets.push(id(a, z))
        }
        for b in z + 1..=2 {
            targets.push(id(2, b))
        }
        for b in (-2..=2).rev() {
            for a in (-3..=1).rev() {
                targets.push(id(a, b))
            }
        }
        for (r, batch) in targets.chunks(8).enumerate() {
            let mut keys = Vec::new();
            halo(&mut keys, batch);
            keys.sort_unstable();
            keys.dedup();
            actual.restore(
                keys.iter()
                    .rev()
                    .filter_map(|k| cold.get(k).map(|v| (*k, *v)))
                    .collect(),
            );
            let seed = Blake2s256::digest(r.to_le_bytes()).into();
            for s in [&mut reference, &mut actual] {
                s.pending.insert(1, batch.to_vec());
                s.open_round(10 + 20 * r as u32);
                s.settle(seed, 5, 22 + 20 * r as u32);
            }
            actual.stage(r as u32 + 1);
            assert_eq!(actual.regions.pending.len(), batch.len());
            for &k in batch {
                assert_eq!(actual.plots[&k], reference.plots[&k]);
                assert_eq!(actual.corners(k), reference.corners(k));
                assert!(cold.insert(k, actual.pack(k)).is_none());
            }
            actual.regions.pending.clear();
            actual.release_read();
            assert!(actual.vertices.is_empty() && actual.plots.is_empty());
            assert_eq!(
                (actual.springs, actual.generated),
                (reference.springs, reference.generated)
            );
        }
        actual.restore(cold.into_iter().collect());
        assert_eq!(actual.plots, reference.plots);
        assert_eq!(actual.vertices, reference.vertices);
    }
}

#[cfg(test)]
#[path = "partition_load.rs"]
mod partition_load;
