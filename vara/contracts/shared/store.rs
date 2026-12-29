// Keep wide rows out of internal tree nodes. One index implementation per key
// type, with stable page offsets and reuse of vacated slots.
use crate::*;
use core::ops::Index;
use log::Log;
#[derive(Encode)]
#[codec(crate=scale_codec)]
pub struct Store<K, V> {
    keys: KeyIndex<K>,
    rows: Log<Option<V>>,
    free: Vec<u64>,
}
impl<K, V> Default for Store<K, V> {
    fn default() -> Self {
        Self {
            keys: Default::default(),
            rows: Default::default(),
            free: Default::default(),
        }
    }
}
impl<K: Ord, V> Store<K, V> {
    pub fn len(&self) -> usize {
        self.keys.len()
    }
    pub fn is_empty(&self) -> bool {
        self.keys.is_empty()
    }
    #[allow(dead_code)]
    pub(crate) fn first_keys(&self, limit: usize) -> Vec<K>
    where
        K: Copy,
    {
        self.keys.keys().take(limit).copied().collect()
    }
    pub fn iter(&self) -> impl Iterator<Item = (&K, &V)> {
        self.keys
            .iter()
            .map(|(k, i)| (k, self.rows.get(*i).unwrap().as_ref().unwrap()))
    }
    #[cfg(test)]
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.iter().map(|(_, v)| v)
    }
    #[cfg(test)]
    pub fn keys(&self) -> impl Iterator<Item = &K> {
        self.keys.keys()
    }
    pub fn clear(&mut self) {
        *self = Self::default();
    }
    pub fn contains_key(&self, key: &K) -> bool {
        self.keys.contains_key(key)
    }
    pub fn get(&self, key: &K) -> Option<&V> {
        self.rows.get(*self.keys.get(key)?)?.as_ref()
    }
    pub fn get_mut(&mut self, key: &K) -> Option<&mut V> {
        self.rows.get_mut(*self.keys.get(key)?)?.as_mut()
    }
    pub fn insert(&mut self, key: K, value: V) -> Option<V> {
        if let Some(row) = self.get_mut(&key) {
            return Some(core::mem::replace(row, value));
        }
        let i = if let Some(i) = self.free.pop() {
            let old = self.rows.get_mut(i).unwrap().replace(value);
            assert!(old.is_none());
            i
        } else {
            self.rows.push(Some(value))
        };
        self.keys.insert(key, i);
        None
    }
    pub fn remove(&mut self, key: &K) -> Option<V> {
        let i = self.keys.remove(key)?;
        self.free.push(i);
        self.rows.get_mut(i).unwrap().take()
    }
}
impl<K: Ord, V> Index<&K> for Store<K, V> {
    type Output = V;
    fn index(&self, key: &K) -> &V {
        self.get(key).unwrap()
    }
}
#[test]
fn page_reuse_is_not_a_second_key() {
    let mut s = Store::default();
    for i in 0..140 {
        assert_eq!(s.insert(i, i + 1), None);
    }
    for i in (0..140).step_by(2) {
        assert_eq!(s.remove(&i), Some(i + 1));
    }
    for i in 0..70 {
        assert_eq!(s.insert(i + 140, i), None);
    }
    assert_eq!(s.rows.len(), 140);
    for i in 0..140 {
        assert_eq!(s.get(&i).copied(), (i % 2 == 1).then_some(i + 1));
    }
    assert_eq!(s.insert(140, 90), Some(0));
    assert_eq!(s[&140], 90);
}

#[cfg(test)]
impl<K: Ord + core::fmt::Debug, V: core::fmt::Debug> core::fmt::Debug for Store<K, V> {
    fn fmt(&self, out: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        out.debug_map().entries(self.iter()).finish()
    }
}
#[cfg(test)]
impl<K: Ord, V: PartialEq> PartialEq for Store<K, V> {
    fn eq(&self, other: &Self) -> bool {
        self.iter().eq(other.iter())
    }
}
