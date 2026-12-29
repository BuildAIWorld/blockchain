// The creator decides business outcomes. A vault only enforces namespace,
// monotone versions and whole-batch idempotence.
use super::*;
use vault::{BATCH, Bucket, Entry, bucket};

#[derive(Default)]
pub(super) struct Rows(BTreeMap<u64, (u64, Vec<u8>)>);

impl Rows {
    fn apply(&mut self, scope: Bucket, batch: Vec<Entry>) -> bool {
        if batch.is_empty()
            || batch.len() > BATCH
            || batch.windows(2).any(|p| p[0].0 >= p[1].0)
            || batch.iter().any(|(k, v, bytes)| {
                bucket(scope.0, *k) != Some(scope)
                    || *v == 0
                    || bytes.is_empty()
                    || bytes.len() > if scope.0 == vault::POSITION { 384 } else { 96 }
                    || self
                        .0
                        .get(k)
                        .is_some_and(|(last, value)| v < last || (v == last && bytes != value))
            })
        {
            return false;
        }
        for (k, v, bytes) in batch {
            self.0.insert(k, (v, bytes));
        }
        true
    }
    fn read(&self, scope: Bucket, ids: Vec<u64>) -> Option<Vec<Entry>> {
        if ids.is_empty()
            || ids.len() > 512
            || ids.iter().any(|k| bucket(scope.0, *k) != Some(scope))
        {
            return None;
        }
        Some(
            ids.into_iter()
                .filter_map(|k| self.0.get(&k).map(|(v, b)| (k, *v, b.clone())))
                .collect(),
        )
    }
}

pub struct Vault<'a>(pub(super) &'a Partition);
#[service]
impl Vault<'_> {
    #[export]
    pub fn apply(
        &mut self,
        origin: [u8; 32],
        label: [u8; 32],
        batch: Vec<(u64, u64, Vec<u8>)>,
    ) -> bool {
        assert_eq!(msg::value(), 0);
        let p = self.0;
        if p.scope != vault::VAULT || msg::source() != p.world || origin != p.origin {
            return false;
        }
        let mut s = p.store.borrow_mut();
        if label != s.head || !s.ledger.apply(vault::parse(label).unwrap(), batch) {
            return false;
        }
        s.count = s.ledger.0.len() as u32;
        true
    }

    #[export]
    pub fn read(
        &self,
        origin: [u8; 32],
        label: [u8; 32],
        ids: Vec<u64>,
    ) -> Option<Vec<(u64, u64, Vec<u8>)>> {
        let p = self.0;
        let s = p.store.borrow();
        if p.scope != vault::VAULT || origin != p.origin || label != s.head {
            return None;
        }
        s.ledger.read(vault::parse(label)?, ids)
    }
}

#[test]
fn atomic_versions_and_scope_are_enforced() {
    let mut rows = Rows::default();
    let a = (1, 1);
    assert_eq!(vault::parse(vault::label(a)), Some(a));
    let first = vec![(1, 1, vec![7]), (2, 2, vec![8])];
    assert!(rows.apply(a, first.clone()));
    assert!(rows.apply(a, first.clone()));
    for wrong in [
        (2, 2, vec![1]),
        (2, 1, vec![8]),
        (1024, 2, vec![8]),
        (1, 3, vec![9]),
    ] {
        assert!(!rows.apply(a, vec![(1, 3, vec![9]), wrong]));
        assert_eq!(rows.read(a, vec![1, 2]), Some(first.clone()));
    }
    assert!(rows.apply(a, vec![(1, 3, vec![9])]));
    assert!(!rows.apply(a, first));
    assert_eq!(rows.read(a, vec![1]), Some(vec![(1, 3, vec![9])]));
    assert_eq!(bucket(2, 1 << 20), Some((2, 0)));
    assert_eq!(bucket(2, (1 << 20) + 1), Some((2, 1)));
    assert_eq!(bucket(2, 0), None);
}

#[test]
#[ignore = "two full physical vaults, every row read and updated"]
fn full_vault_load() {
    for role in [vault::LAND, vault::BAG] {
        let mut rows = Rows::default();
        let make = |i: u64, version: u64| {
            let key = if role == vault::LAND {
                ((i >> 10) << 20) | (i & 1023)
            } else {
                i + 1
            };
            // Title(owner, rights, prepared) and remaining, or resident stock.
            let bytes = if role == vault::LAND {
                (
                    Some((i + 1, (version, 0u64, 0u64, 0u8, 0u64, 0u64), version == 2)),
                    Some([10 - version as u32, 2u32]),
                )
                    .encode()
            } else {
                ([i + 1, version], i + version).encode()
            };
            (key, version, bytes)
        };
        let scope = bucket(role, make(0, 1).0).unwrap();
        for version in 1..=2 {
            for start in (0..1_048_576u64).step_by(BATCH) {
                let batch: Vec<_> = (start..start + BATCH as u64)
                    .map(|i| make(i, version))
                    .collect();
                assert!(rows.apply(scope, batch.clone()));
                assert!(rows.apply(scope, batch));
                if version > 1 {
                    assert!(!rows.apply(scope, vec![make(start, version - 1)]));
                }
            }
            assert_eq!(rows.0.len(), 1_048_576);
            for start in (0..1_048_576u64).step_by(512) {
                let expected: Vec<_> = (start..start + 512).map(|i| make(i, version)).collect();
                let ids = expected.iter().map(|r| r.0).collect();
                assert_eq!(rows.read(scope, ids).unwrap(), expected);
            }
            println!(
                "scope={scope:?} version={version} rows={} bytes={}",
                rows.0.len(),
                rows.0.encoded_size()
            );
        }
    }
}

#[test]
#[ignore = "write and read a full subject bucket with maximal position payloads"]
fn full_position_load() {
    let mut rows = Rows::default();
    let b = bucket(vault::POSITION, 1).unwrap();
    let n = 524_288;
    assert_eq!(bucket(vault::POSITION, n), Some(b));
    assert_ne!(bucket(vault::POSITION, n + 1), Some(b));
    assert!(!rows.apply(b, vec![(1, 1, vec![0; 385])]));
    for v in [1u64, 2] {
        let make = |k: u64| {
            let l = (
                k,
                2u32,
                v,
                Some((ActorId::new([3; 32]), u128::from(k))),
                ("a".repeat(96), 1u32, 1u8),
                Some((1u32, vec![k; 20], 100u128)),
                v,
            );
            (k, v, l.encode())
        };
        for start in (1..=n).step_by(BATCH) {
            let batch = (start..start + BATCH as u64).map(make).collect::<Vec<_>>();
            assert!(rows.apply(b, batch.clone()));
            assert!(rows.apply(b, batch));
        }
        assert_eq!(rows.0.len(), n as usize);
        for start in (1..=n).step_by(512) {
            let ids: Vec<_> = (start..start + 512).collect();
            assert_eq!(
                rows.read(b, ids.clone()).unwrap(),
                ids.into_iter().map(make).collect::<Vec<_>>()
            );
        }
        println!(
            "version={v} rows={n} bytes={} payload={}",
            rows.0.encoded_size(),
            make(1).2.len()
        );
    }
}
