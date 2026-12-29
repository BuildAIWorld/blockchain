// Closed ledger rows, grouped by source and hash prefix. The exact key lives
// next to the value. The digest chain covers boundaries, payload and order.
use super::*;

pub const BASE: u32 = 1 << 25;
const MAX_BYTES: u32 = 8 * 1024 * 1024;
const ROWS: usize = 4096;
const SEGMENTS: usize = 16;
type Item = (Vec<u8>, Vec<u8>);
type ResultRow = (u32, u32, RootDigest);
#[derive(Default)]
struct Page {
    bytes: u32,
    entries: Vec<Item>,
    head: RootDigest,
}
#[derive(Default)]
pub(super) struct History {
    full: bool,
    pages: Vec<Page>,
    lookup: BTreeMap<Vec<u8>, (u32, u32)>,
}
fn group(key: &[u8]) -> u32 {
    BASE + u32::from(Blake2s256::digest(key)[0])
}
impl History {
    fn at(&self, (page, i): (u32, u32)) -> Option<&Item> {
        self.pages.get(page as usize)?.entries.get(i as usize)
    }

    fn append(
        &mut self,
        origin: RootDigest,
        scope: u32,
        parent: RootDigest,
        key: Vec<u8>,
        value: Vec<u8>,
    ) -> Option<ResultRow> {
        if group(&key) != scope
            || key.is_empty()
            || key.len() > 64
            || value.is_empty()
            || value.len() > 65536
        {
            return None;
        }
        if let Some(&loc) = self.lookup.get(&key) {
            let old = self.at(loc)?;
            return (old.0 == key && old.1 == value).then_some((
                loc.0,
                loc.1,
                self.pages[loc.0 as usize].head,
            ));
        }
        if self.full {
            return Some((u32::MAX, 0, self.pages.last()?.head));
        }
        let length = (key.len() + value.len() + 8) as u32;
        let prior = self.pages.last().map(|p| p.head).unwrap_or(parent);
        if self
            .pages
            .last()
            .is_none_or(|p| p.entries.len() == ROWS || p.bytes + length > MAX_BYTES)
        {
            if self.pages.len() >= SEGMENTS {
                self.full = true;
                return Some((u32::MAX, 0, prior));
            }
            self.pages.push(Page::default());
        }
        let number = (self.pages.len() - 1) as u32;
        let page = self.pages.last_mut().unwrap();
        let i = page.entries.len() as u32;
        page.head = Blake2s256::digest(
            (
                b"MAW/history/1",
                origin,
                scope,
                prior,
                number,
                i,
                &key,
                &value,
            )
                .encode(),
        )
        .into();
        self.lookup.insert(key.clone(), (number, i));
        page.bytes += length;
        page.entries.push((key, value));
        Some((number, i, page.head))
    }
}

pub struct Records<'a>(pub(super) &'a Partition);
#[service]
impl Records<'_> {
    #[export]
    pub fn commit(
        &mut self,
        origin: [u8; 32],
        key: Vec<u8>,
        value: Vec<u8>,
    ) -> Option<(u32, u32, [u8; 32])> {
        let p = self.0;
        assert_eq!(msg::value(), 0);
        if p.world != msg::source() || p.origin != origin {
            return None;
        }
        let mut s = p.store.borrow_mut();
        let parent = s.head;
        let result = s.history.append(origin, p.scope, parent, key, value)?;
        s.count = s.history.lookup.len() as u32;
        Some(result)
    }
    #[export]
    pub fn find(&self, origin: [u8; 32], key: Vec<u8>) -> Option<(Option<Vec<u8>>, [u8; 32])> {
        let p = self.0;
        if p.origin != origin || group(&key) != p.scope {
            return None;
        }
        let s = p.store.borrow();
        let value = if let Some(&loc) = s.history.lookup.get(&key) {
            let row = s.history.at(loc)?;
            if row.0 != key {
                return None;
            }
            Some(row.1.clone())
        } else {
            None
        };
        Some((value, s.head))
    }
    #[export]
    pub fn segment(&self, page: u32) -> Option<(u32, u32, [u8; 32])> {
        let s = self.0.store.borrow();
        let p = s.history.pages.get(page as usize)?;
        Some((p.entries.len() as u32, p.bytes, p.head))
    }
    #[export]
    pub fn entry(&self, page: u32, index: u32) -> Option<(Vec<u8>, Vec<u8>)> {
        self.0.store.borrow().history.at((page, index)).cloned()
    }
}

#[test]
fn append_checks_key_bytes_and_segment_bounds() {
    let mut h = History::default();
    let origin = [1; 32];
    let first = 1u64.encode();
    let scope = group(&first);
    let put = |h: &mut History, k: Vec<u8>, data| h.append(origin, scope, [0; 32], k, data);
    let a = put(&mut h, first.clone(), vec![1]).unwrap();
    assert_eq!(put(&mut h, first.clone(), vec![1]), Some(a));
    assert!(put(&mut h, first.clone(), vec![2]).is_none());
    assert!(put(&mut h, first.clone(), vec![]).is_none());
    assert!(put(&mut h, first, vec![0; 65537]).is_none());
    let mut n = 2u64;
    while h.pages.len() == 1 {
        let key = n.encode();
        n += 1;
        if group(&key) == scope {
            put(&mut h, key, vec![1; 65536]).unwrap();
        }
    }
    assert!(h.pages[0].bytes <= MAX_BYTES);
    assert_eq!(h.pages[1].entries.len(), 1);
    assert_ne!(h.pages[0].head, h.pages[1].head);
}

// Rebuild independently from ordered rows, without trusting cached indexes.
#[cfg(test)]
fn verified(history: &History, origin: RootDigest, scope: u32, mut head: RootDigest) -> bool {
    let mut index = BTreeMap::new();
    for (p, page) in history.pages.iter().enumerate() {
        for (i, (key, value)) in page.entries.iter().enumerate() {
            let pos = (p as u32, i as u32);
            if group(key) != scope || index.insert(key.clone(), pos).is_some() {
                return false;
            }
            head = Blake2s256::digest(
                (
                    b"MAW/history/1",
                    origin,
                    scope,
                    head,
                    pos.0,
                    pos.1,
                    key,
                    value,
                )
                    .encode(),
            )
            .into();
        }
        if head != page.head {
            return false;
        }
    }
    index == history.lookup
}

#[test]
fn reconstruction_rejects_corruption_in_the_actual_history() {
    let mut h = History::default();
    let origin = [42; 32];
    let prior = [37; 32];
    let mut keys = (0u64..).map(|n| n.encode()).filter(|k| group(k) == BASE);
    for _ in 0..=ROWS {
        let k = keys.next().unwrap();
        h.append(origin, BASE, prior, k.clone(), k).unwrap();
    }
    assert_eq!(h.pages.len(), 2);
    assert!(verified(&h, origin, BASE, prior));
    assert!(!verified(&h, [0; 32], BASE, prior));
    assert!(!verified(&h, origin, BASE, [0; 32]));
    h.pages[0].entries[0].1[0] ^= 1;
    assert!(!verified(&h, origin, BASE, prior));
    h.pages[0].entries[0].1[0] ^= 1;
    h.pages.swap(0, 1);
    assert!(!verified(&h, origin, BASE, prior));
    h.pages.swap(0, 1);
    let last = h.pages.pop().unwrap();
    assert!(!verified(&h, origin, BASE, prior));
    h.pages.push(last);
    assert!(verified(&h, origin, BASE, prior));
    h.lookup.clear();
    assert!(!verified(&h, origin, BASE, prior));
}

#[test]
#[ignore = "rebuild the two million rows exported by World or Land"]
fn verify_closed_history() {
    use std::io::{BufReader, Read};
    let world = std::env::var_os("WORLD_HISTORY_ROWS");
    let kind = if world.is_some() { 2 } else { 1 };
    let path = world
        .or_else(|| std::env::var_os("LAND_HISTORY_ROWS"))
        .unwrap();
    let origin = [42; 32];
    let mut stores: BTreeMap<u32, History> = BTreeMap::new();
    let mut hash = Blake2s256::new();
    for write in [true, false] {
        let mut f = BufReader::new(std::fs::File::open(&path).unwrap());
        for n in 0..2_000_000 {
            let mut len = [0; 4];
            f.read_exact(&mut len).unwrap();
            let mut bytes = vec![0; u32::from_le_bytes(len) as usize];
            f.read_exact(&mut bytes).unwrap();
            let mut tail = bytes.as_slice();
            let (key, value) = Item::decode(&mut tail).unwrap();
            assert!(tail.is_empty());
            assert_eq!(key[0], if n % 2 == 0 { 0 } else { kind });
            let scope = group(&key);
            let book = stores.entry(scope).or_default();
            if write {
                book.append(origin, scope, [0; 32], key, value).unwrap();
            } else {
                assert_eq!(book.at(book.lookup[&key]), Some(&(key, value)));
                hash.update(bytes);
            }
        }
        assert_eq!(f.read(&mut [0; 1]).unwrap(), 0);
    }
    let mut segments = 0;
    for (&scope, h) in &stores {
        segments += h.pages.len();
        assert!(verified(h, origin, scope, [0; 32]));
    }
    println!(
        "buckets={} segments={segments} max={} index={} hash={}",
        stores.len(),
        stores.values().map(|h| h.lookup.len()).max().unwrap(),
        stores
            .values()
            .map(|h| h.lookup.encoded_size())
            .sum::<usize>(),
        sails_rs::hex::encode(hash.finalize())
    );
}

#[test]
#[ignore = "fill one 16-segment actor and verify rollover without losing the old index"]
fn full_history_rollover() {
    let origin = [42; 32];
    let mut old = History::default();
    let mut keys = (0u64..).map(|n| n.encode()).filter(|k| group(k) == BASE);
    for i in 0..ROWS * SEGMENTS {
        let k = keys.next().unwrap();
        let (page, slot, _) = old.append(origin, BASE, [0; 32], k.clone(), k).unwrap();
        assert_eq!((page as usize, slot as usize), (i / ROWS, i % ROWS));
    }
    let head = old.pages.last().unwrap().head;
    let next = keys.next().unwrap();
    assert_eq!(
        old.append(origin, BASE, [0; 32], next.clone(), next.clone()),
        Some((u32::MAX, 0, head))
    );
    assert!(old.full && !old.lookup.contains_key(&next));
    let mut new = History::default();
    let prior = [37; 32];
    let (page, slot, digest) = new
        .append(origin, BASE, prior, next.clone(), next.clone())
        .unwrap();
    assert_eq!((page, slot), (0, 0));
    let expected: RootDigest = Blake2s256::digest(
        (
            b"MAW/history/1",
            origin,
            BASE,
            prior,
            page,
            slot,
            &next,
            &next,
        )
            .encode(),
    )
    .into();
    assert_eq!(digest, expected);
    for (key, loc) in &old.lookup {
        assert_eq!(old.at(*loc), Some(&(key.clone(), key.clone())));
    }
    let first = old.at((0, 0)).unwrap().0.clone();
    assert!(
        old.append(origin, BASE, [0; 32], first.clone(), vec![0])
            .is_none()
    );
    assert_eq!(
        old.append(origin, BASE, [0; 32], first.clone(), first),
        Some((0, 0, old.pages[0].head))
    );
    assert_eq!(old.lookup.len(), ROWS * SEGMENTS);
}
