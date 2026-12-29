// Sorted, nonempty leaf pages. Splits move directory entries rather than
// shifting every subsequent key. The encoded index is private to World.
use crate::*;
const WIDTH: usize = 128;
#[derive(Encode)]
#[codec(crate=scale_codec)]
pub struct KeyIndex<K> {
    count: u32,
    pages: Vec<Vec<(K, u64)>>,
}
impl<K> Default for KeyIndex<K> {
    fn default() -> Self {
        Self {
            count: 0,
            pages: vec![],
        }
    }
}
impl<K: Ord> KeyIndex<K> {
    pub fn len(&self) -> usize {
        self.count as usize
    }
    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
    pub fn iter(&self) -> impl Iterator<Item = (&K, &u64)> {
        self.pages.iter().flatten().map(|(k, i)| (k, i))
    }
    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.iter().map(|p| p.0)
    }
    fn page(&self, key: &K) -> usize {
        self.pages
            .partition_point(|p| &p[0].0 <= key)
            .saturating_sub(1)
    }
    fn find(&self, key: &K) -> Option<(usize, usize)> {
        let p = self.page(key);
        let i = self.pages.get(p)?.binary_search_by(|r| r.0.cmp(key)).ok()?;
        Some((p, i))
    }
    pub fn get(&self, key: &K) -> Option<&u64> {
        let (p, i) = self.find(key)?;
        Some(&self.pages[p][i].1)
    }
    pub fn contains_key(&self, key: &K) -> bool {
        self.find(key).is_some()
    }
    pub fn insert(&mut self, key: K, row: u64) {
        let p = self.page(&key);
        if self.pages.is_empty() {
            self.pages.push(vec![]);
        }
        let page = &mut self.pages[p];
        let Err(i) = page.binary_search_by(|r| r.0.cmp(&key)) else {
            self::panic!("duplicate key")
        };
        page.insert(i, (key, row));
        if page.len() == WIDTH {
            let upper = page.split_off(WIDTH / 2);
            self.pages.insert(p + 1, upper);
        }
        self.count = self.count.checked_add(1).unwrap();
    }
    pub fn remove(&mut self, key: &K) -> Option<u64> {
        let (p, i) = self.find(key)?;
        let page = &mut self.pages[p];
        let row = page.remove(i).1;
        if page.is_empty() {
            self.pages.remove(p);
        }
        self.count -= 1;
        Some(row)
    }
}
#[test]
fn split_reuse_and_mixed_key_order() {
    let mut a = KeyIndex::default();
    let mut b = BTreeMap::new();
    for round in 0..4 {
        for i in 0..4096u64 {
            let k = (i * 4017 + round) % 4096;
            if !a.contains_key(&k) {
                a.insert(k, i);
                assert_eq!(b.insert(k, i), None);
            }
        }
        for k in (0..4096u64).skip(round as usize).step_by(3) {
            assert_eq!(a.remove(&k), b.remove(&k));
        }
        assert!(a.iter().eq(b.iter()));
        assert_eq!(a.len(), b.len());
    }
    for (k, i) in b {
        assert_eq!(a.remove(&k), Some(i));
    }
    assert!(a.is_empty() && a.pages.is_empty());
}
