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
}
