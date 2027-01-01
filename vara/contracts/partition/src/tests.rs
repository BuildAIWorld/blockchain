use super::*;
#[test]
fn sparse_delivery_is_atomic_and_replayable() {
    let mut s = Store::default();
    let rows = vec![
        (0, [[3; 23]; 2]),
        (63, [[5; 23]; 2]),
        (64, [[7; 23]; 2]),
        (1 << 20, [[9; 23]; 2]),
    ];
    assert!(s.put(1, rows.clone()));
    assert!(!s.put(1, vec![(1, [[0; 23]; 2]), (63, [[0; 23]; 2])]));
    assert_eq!(s.get(1), None);
    assert!(!s.put(1, vec![(1024, [[1; 23]; 2])]));
    assert!(!s.put(1, vec![(1 << 40, [[1; 23]; 2])]));
    assert!(!s.put(1, vec![(2, [[1; 23]; 2]), (2, [[2; 23]; 2])]));
    assert!(s.put(1, vec![(1, [[1; 23]; 2])]));
    assert!(s.put(1, rows.clone()));
    for (k, r) in rows {
        assert_eq!(s.get(k), Some(r))
    }
    assert_eq!(s.count, 5);
    for (offset, key) in [0, 1, 63, 64, 1 << 20].into_iter().enumerate() {
        assert_eq!(s.tile_at(1, offset as u32), coordinates::coords(key));
    }
    assert_eq!(s.tile_at(1, 5), None);
    assert_eq!(s.tile_at(HISTORY, 0), None);
    assert_eq!(region((1 << 40) - 1), Some(REGIONS));
}
#[test]
fn segment_rejects_gaps_forks_and_other_roles() {
    let mut s = Store::default();
    assert_eq!(s.append(HISTORY, 2, vec![1]), None);
    assert_eq!(s.append(1, 1, vec![1]), None);
    for n in 1..=SEGMENT {
        let head = s.append(HISTORY, n, vec![1]).unwrap();
        assert_eq!(s.append(HISTORY, n, vec![1]), Some(head));
        assert_eq!(s.append(HISTORY, n, vec![2]), None);
    }
    assert_eq!(s.append(HISTORY, SEGMENT + 1, vec![1]), None);
}

#[test]
fn fill_and_read_back_an_entire_region() {
    let mut s = Store::default();
    for z in 0..1024u64 {
        for x in (0..1024u64).step_by(64) {
            let first = (z << 20) + x;
            let rows = (first..first + 64)
                .map(|key| {
                    let mut r = [[0; 23]; 2];
                    r[0][..8].copy_from_slice(&key.to_le_bytes());
                    (key, r)
                })
                .collect();
            assert!(s.put(1, rows))
        }
    }
    for z in 0..1024u64 {
        for x in 0..1024 {
            let key = (z << 20) + x;
            assert_eq!(s.get(key).unwrap()[0][..8], key.to_le_bytes());
        }
    }
    assert_eq!((s.count, s.lines.len()), (1048576, 16384));
    for i in [0, 63, 64, 8191, 8192, 1048575] {
        assert_eq!(s.tile_at(1, i), Some((i as i32 % 1024 - 524288, i as i32 / 1024 - 524288)));
    }
    assert_eq!(s.tile_at(1, 1048576), None);
}

#[test]
fn sparse_bands_use_only_committed_bits() {
    let mut s = Store::default();
    let row = [[0; 23]; 2];
    let point = |n| (523264 + n, 523264 + n);
    for i in [1023, 0, 8, 7, 512, 8] {
        assert!(s.put(REGIONS, vec![(to_key(point(i)), row)]));
    }
    for (index, i) in [0, 7, 8, 512, 1023].into_iter().enumerate() {
        assert_eq!(s.tile_at(REGIONS, index as u32), Some(point(i)));
    }
    assert_eq!(s.tile_at(REGIONS, 5), None);
}

#[test]
#[ignore = "read World export from WORLD_REGION_ROWS"]
fn verify_dense_terrain() {
    use std::io::{BufReader, Read};
    let file = std::fs::File::open(std::env::var_os("WORLD_REGION_ROWS").unwrap()).unwrap();
    assert_eq!(file.metadata().unwrap().len(), 1024 * 1024 * 46);
    let mut input = BufReader::new(file);
    let mut s = Store::default();
    let scope = region(coordinates::id(0, 0)).unwrap();
    let mut written = Blake2s256::new();
    let mut read = Blake2s256::new();
    let mut rows = [[[0u8; 23]; 2]; 64];
    for y in 0..1024 {
        for x in (0..1024).step_by(64) {
            let bytes = rows.as_flattened_mut().as_flattened_mut();
            input.read_exact(bytes).unwrap();
            written.update(bytes);
            let start = coordinates::id(x, y);
            let batch: Batch = rows
                .into_iter()
                .enumerate()
                .map(|(i, row)| (start + i as u64, row))
                .collect();
            assert!(s.put(scope, batch.clone()));
            assert!(s.put(scope, batch));
        }
    }
    assert_eq!((s.count, s.lines.len()), (1048576, 16384));
    let k = coordinates::id(1023, 1023);
    let mut bad = s.get(k).unwrap();
    bad[0][16] ^= 1;
    assert!(!s.put(scope, vec![(k, bad)]));
    for y in 0..1024 {
        for x in 0..1024 {
            read.update(s.get(coordinates::id(x, y)).unwrap().as_flattened());
        }
    }
    let digest = read.finalize();
    assert_eq!(digest, written.finalize());
    println!(
        "cells={} lines={} hash={}",
        s.count,
        s.lines.len(),
        sails_rs::hex::encode(digest)
    );
}
