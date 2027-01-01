#![cfg_attr(target_arch = "wasm32", no_std)]
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use sails_rs::{gstd::msg, prelude::*};
mod history;
pub use history::Records;
mod ledger;
#[path = "../../shared/region.rs"]
mod region;
#[path = "../../shared/vault.rs"]
mod vault;
pub use ledger::Vault;
use region::*;
#[path = "../../shared/coordinates.rs"]
#[allow(dead_code)]
mod coordinates;
use coordinates::{Point, to_key};

type RootDigest = [u8; 32];
type Batch = Vec<(u64, Row)>;

// One sparse line per occupied 64-cell row of a Chunk. Inserting a
// cell shifts at most 63 rows. Neither the chunk nor the region is prefilled.
#[derive(Default)]
struct Line {
    bits: u64,
    rows: Vec<Row>,
}
#[derive(Default)]
struct Store {
    ledger: ledger::Rows,
    history: history::History,
    lines: BTreeMap<u16, Line>,
    count: u32,
    // 128 bands of eight rows. A lookup scans at most 128 sparse lines.
    bands: [[u16; 16]; 8],
    records: Vec<(RootDigest, Vec<u8>)>,
    head: RootDigest,
}

fn slot(k: u64) -> (u16, u64) {
    (
        (((k >> 20) & 1023) * 16 + ((k >> 6) & 15)) as u16,
        1 << (k & 63),
    )
}
impl Store {
    fn get(&self, k: u64) -> Option<Row> {
        let (line, bit) = slot(k);
        let page = self.lines.get(&line)?;
        (page.bits & bit != 0).then(|| page.rows[(page.bits & (bit - 1)).count_ones() as usize])
    }

    fn put(&mut self, scope: u32, batch: Batch) -> bool {
        if batch.is_empty() || batch.len() > 64 || batch.windows(2).any(|w| w[0].0 >= w[1].0) {
            return false;
        }
        // Check the whole request before any updates, including overlapping retries.
        if batch.iter().any(|(id, row)| {
            region(*id) != Some(scope) || self.get(*id).is_some_and(|prior| prior != *row)
        }) {
            return false;
        }
        for (id, row) in batch {
            let (key, bit) = slot(id);
            let line = self.lines.entry(key).or_default();
            if line.bits & bit == 0 {
                line.rows
                    .insert((line.bits & (bit - 1)).count_ones() as usize, row);
                line.bits |= bit;
                let band = usize::from(key) / 128;
                self.bands[band / 16][band % 16] += 1;
                self.count += 1;
            }
        }
        true
    }

    fn tile_at(&self, scope: u32, mut offset: u32) -> Option<Point> {
        if offset >= self.count || !(1..=REGIONS).contains(&scope) {
            return None;
        }
        for (band, &count) in self.bands.iter().flatten().enumerate() {
            if offset >= u32::from(count) {
                offset -= u32::from(count);
                continue;
            }
            let start = band as u16 * 128;
            for (&key, line) in self.lines.range(start..start + 128) {
                let mut bits = line.bits;
                if offset >= bits.count_ones() {
                    offset -= bits.count_ones();
                    continue;
                }
                for _ in 0..offset {
                    bits &= bits - 1;
                }
                let x = ((scope - 1) % 1024) * 1024 + u32::from(key % 16) * 64 + bits.trailing_zeros();
                let y = ((scope - 1) / 1024) * 1024 + u32::from(key / 16);
                return Some((x as i32 - 524288, y as i32 - 524288));
            }
            break;
        }
        None
    }

    fn append(&mut self, scope: u32, round: u32, data: Vec<u8>) -> Option<RootDigest> {
        let index = round.checked_sub(1)?;
        if scope != HISTORY | (index / SEGMENT) || data.is_empty() || data.len() > 262144 {
            return None;
        }
        let i = (index % SEGMENT) as usize;
        if let Some((root, old)) = self.records.get(i) {
            return (*old == data).then_some(*root);
        }
        if self.records.len() != i {
            return None;
        }
        self.head = Blake2s256::digest((self.head, round, &data).encode()).into();
        self.records.push((self.head, data));
        Some(self.head)
    }
}

pub struct Partition {
    world: ActorId,
    scope: u32,
    origin: RootDigest,
    store: cell::RefCell<Store>,
}
#[program]
impl Partition {
    pub fn new(scope: u32, origin: RootDigest, previous: RootDigest) -> Self {
        assert!(
            msg::value() == 0
                && ((1..=REGIONS).contains(&scope)
                    || scope >= HISTORY
                    || (history::BASE..history::BASE + 256).contains(&scope)
                    || (scope == vault::VAULT && vault::parse(previous).is_some()))
        );
        Self {
            world: msg::source(),
            scope,
            origin,
            store: cell::RefCell::new(Store {
                head: previous,
                ..Default::default()
            }),
        }
    }
    pub fn storage(&self) -> Storage<'_> {
        Storage(self)
    }
    pub fn vault(&self) -> Vault<'_> {
        Vault(self)
    }
    pub fn records(&self) -> Records<'_> {
        Records(self)
    }
}

pub struct Storage<'a>(&'a Partition);
#[service]
impl Storage<'_> {
    #[export]
    pub fn descriptor(&self) -> (ActorId, RootDigest, u32, u32, u32, RootDigest) {
        let s = self.0.store.borrow();
        (
            self.0.world,
            self.0.origin,
            self.0.scope,
            s.count,
            s.records.len() as u32,
            s.head,
        )
    }
    #[export]
    pub fn put(&mut self, rows: Vec<(u64, [[u8; 23]; 2])>) -> bool {
        assert_eq!(msg::value(), 0);
        msg::source() == self.0.world && self.0.store.borrow_mut().put(self.0.scope, rows)
    }
    #[export]
    pub fn cells(&self, plots: Vec<Point>) -> Option<Vec<(Point, [[u8; 23]; 2])>> {
        if plots.is_empty()
            || plots.len() > 512
            || plots
                .iter()
                .any(|&p| region(to_key(p)) != Some(self.0.scope))
        {
            return None;
        }
        let s = self.0.store.borrow();
        Some(
            plots
                .into_iter()
                .filter_map(|p| s.get(to_key(p)).map(|r| (p, r)))
                .collect(),
        )
    }
    #[export]
    pub fn chunk(&self, x: i32, y: i32) -> Option<Vec<u64>> {
        if !(-8192..8192).contains(&x) || !(-8192..8192).contains(&y) {
            return None;
        }
        let k = (((y + 8192) as u64) << 26) | (((x + 8192) as u64) << 6);
        if region(k) != Some(self.0.scope) {
            return None;
        }
        let s = self.0.store.borrow();
        Some(
            (0..64)
                .map(|i| s.lines.get(&slot(k + (i << 20)).0).map_or(0, |r| r.bits))
                .collect(),
        )
    }
    #[export]
    pub fn tile_at(&self, offset: u32) -> Option<Point> {
        self.0.store.borrow().tile_at(self.0.scope, offset)
    }
    #[export]
    pub fn archive(&mut self, round: u32, data: Vec<u8>) -> Option<RootDigest> {
        assert_eq!(msg::value(), 0);
        if msg::source() != self.0.world {
            return None;
        }
        self.0.store.borrow_mut().append(self.0.scope, round, data)
    }
    #[export]
    pub fn record(&self, round: u32) -> Option<(RootDigest, Vec<u8>)> {
        let i = round.checked_sub(1)?;
        if self.0.scope != HISTORY | (i / SEGMENT) {
            return None;
        }
        self.0
            .store
            .borrow()
            .records
            .get((i % SEGMENT) as usize)
            .cloned()
    }
}
#[cfg(test)]
mod tests;
