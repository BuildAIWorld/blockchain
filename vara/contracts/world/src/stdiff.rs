//! One time input per round, one spatial sample per admitted coordinate.
use crate::*;
use sampling::Hash;

// SCALE for (domain: u8, seed: [u8; 32], coordinate: u64).
// Only the final eight bytes vary across a batch.
pub(crate) struct Draw([u8; 41]);

#[repr(u8)]
#[derive(Clone, Copy)]
pub(crate) enum Domain {
    Discoverer = 0,
    Terrain = 1,
    Capacity = 2,
    Center = 3,
}

impl Draw {
    pub(crate) fn new(domain: Domain, seed: Hash) -> Self {
        let mut bytes = [0; 41];
        bytes[0] = domain as u8;
        bytes[1..33].copy_from_slice(&seed);
        Self(bytes)
    }

    pub(crate) fn at(&mut self, key: CoordinateKey) -> Hash {
        self.0[33..].copy_from_slice(&key.to_le_bytes());
        Blake2s256::digest(self.0.as_slice()).into()
    }

    pub(crate) fn field(mut self, keys: impl ExactSizeIterator<Item = CoordinateKey>) -> Vec<Hash> {
        keys.map(|key| self.at(key)).collect()
    }
}

#[cfg(test)]
#[path = "stdiff_tests.rs"]
mod tests;
