use super::*;
const A: TokenId = 1;
const B: TokenId = 2;
#[test]
fn harvesting_cannot_replay_or_take_another_title() {
    let mut m = Matrix::create([0; 32]);
    let c = m.centers[0];
    let stock = m.plots[&(c + 1)].wood;
    assert!(!m.harvest(A, c + 1, 0, stock, 1));
    assert!(m.buy(A, &[c + 1], 0));
    assert!(!m.harvest(B, c + 1, 0, stock, 1));
    assert!(m.harvest(A, c + 1, 0, stock, 1));
    assert!(!m.harvest(A, c + 1, 0, stock, 1));
    assert!(!m.harvest(B, c, 1, m.plots[&c].ore, 1));
    assert!(m.buy(B, &[c], 0));
    assert!(m.harvest(B, c, 1, m.plots[&c].ore, 1));
    assert_eq!(m.inventory[&A], [1, 0]);
    assert_eq!(m.inventory[&B], [0, 1]);
    assert_eq!(m.plots[&(c + 1)].wood + 1, stock);
}
#[test]
fn genesis_is_reproducible_sparse_and_bounded() {
    let m = Matrix::create([0; 32]);
    assert_eq!(m.plots, Matrix::create([0; 32]).plots);
    assert_ne!(m.centers, Matrix::create([1; 32]).centers);
    assert_eq!(m.plots.len(), 108);
    assert_eq!(m.plots.values().filter(|p| p.sale).count(), 108);
    for &c in &m.centers {
        assert!(m.plots[&c].sale);
        assert!(m.eligible(c - 2));
        assert!(!m.eligible(c - 3));
        assert!(!m.eligible(c - 2 - 2 * SIDE as Id));
    }
    assert!(!m.eligible((SIDE * SIDE) as Id));
    assert!(!m.eligible(u64::MAX));
    assert!(!neighbors(256).any(|i| i == 255));
    assert_eq!(neighbors(0).count(), 4);
    assert_eq!(neighbors(65535).count(), 4);
}
#[test]
fn one_discovery_one_fee_loser_refunded() {
    let mut m = Matrix::create([0; 32]);
    let id = m.centers[0] + 2;
    for who in [A, B] {
        m.pending.insert(who, vec![id]);
    }
    let (revenue, refunds) = m.settle([7; 32], 9, 10);
    assert_eq!(revenue, FEE);
    assert_eq!(m.burn, FEE);
    assert_eq!(refunds.iter().map(|r| r.1).sum::<u128>(), FEE);
    assert_eq!(m.plots.len(), 109);
    assert_eq!(m.plots[&id].owner, 0);
    assert!(m.eligible(id + 1));
    assert!(m.accept(A, 1, 11, vec![id + 1]).is_empty());
    assert_eq!(
        m.wood + m.plots.values().map(|p| p.wood as u64).sum::<u64>(),
        WOOD
    );
    assert_eq!(
        m.ore + m.plots.values().map(|p| p.ore as u64).sum::<u64>(),
        ORE
    );
}
#[test]
fn priority_expires_at_exact_block_and_titles_never_duplicate() {
    let mut m = Matrix::create([2; 32]);
    let c = m.centers[0];
    let id = c + 1;
    let p = m.plots.get_mut(&id).unwrap();
    p.discoverer = A;
    p.until = 210;
    assert!(!m.buy(B, &[id], 209));
    assert!(!m.buy(A, &[id, id], 209));
    m.plots.get_mut(&(c - 1)).unwrap().sale = false;
    assert!(!m.buy(A, &[id, c - 1], 209));
    assert_eq!(m.sales, 0);
    assert!(m.buy(B, &[id], 210));
    assert!(!m.buy(A, &[id], 211));
    assert_eq!(m.plots[&id].discoverer, A);
    assert_eq!(m.plots[&id].owner, B);
    assert_eq!(m.burn, PRICE / 2);
}
#[test]
fn prepare_is_atomic_and_conserves_stock() {
    let mut m = Matrix::create([2; 32]);
    let id = m.centers[0] + 1;
    assert!(m.buy(A, &[id], 0));
    let [wood, ore] = m.plots[&id].initial;
    assert!(m.harvest(A, id, 0, wood, 2));
    assert!(!m.prepare(A, id));
    assert_eq!(m.inventory[&A], [2, 0]);
    assert!(m.harvest(A, id, 1, ore, 1));
    assert!(!m.prepare(B, id));
    assert!(m.prepare(A, id));
    assert!(!m.prepare(A, id));
    assert_eq!(m.inventory[&A], [0, 0]);
    assert_eq!(m.extracted, [2, 1]);
    assert_eq!(m.prepared, 1);
    assert_eq!(m.plots[&id].initial, [wood, ore]);
    assert_eq!(
        m.wood + m.plots.values().map(|p| p.wood as u64).sum::<u64>() + m.extracted[0],
        WOOD
    );
}

#[test]
fn centers_are_ordinary_land_and_remain_navigation_targets() {
    let mut m = Matrix::create([7; 32]);
    let centers = m.centers.clone();
    assert_eq!(centers.len(), 12);
    for batch in centers.chunks(MAX_BATCH) {
        assert!(m.buy(A, batch, 0));
    }
    for &id in &centers {
        let [wood, ore] = m.plots[&id].initial;
        assert!(!m.buy(B, &[id], 1));
        assert!(!m.harvest(B, id, 0, wood, 1));
        assert!(m.harvest(A, id, 0, wood, 2));
        assert!(m.harvest(A, id, 1, ore, 1));
        assert!(m.prepare(A, id));
        assert!(m.eligible(id + 2));
    }
    assert_eq!(m.centers, centers);
    assert_eq!(m.sales, 12);
    assert_eq!(m.burn, 12 * PRICE / 2);
}

#[test]
fn origins_cover_all_sectors_with_spacing() {
    for seed in [0, 12, 255] {
        let m = Matrix::create([seed; 32]);
        for (i, &id) in m.centers.iter().enumerate() {
            let (x, z) = coords(id).unwrap();
            assert_eq!((x + 128) / 64, (i % 4) as i32);
            assert_eq!((z + 128) * 3 / 256, (i / 4) as i32);
            for &other in &m.centers[..i] {
                let (a, b) = coords(other).unwrap();
                assert!((x - a).abs().max((z - b).abs()) >= 52);
            }
        }
    }
}

#[test]
fn last_slot_is_charged_once_and_no_crossing_before_genesis() {
    let mut m = Matrix::create([7; 32]);
    let p = m.plots[&m.centers[0]].clone();
    m.plots.insert(id(127, 0), p);
    let a = id(128, 0);
    assert!(!m.eligible(a));
    m.grid.revealed = CAP - 1;
    assert!(m.eligible(a));
    assert!(!m.eligible(id(129, 0)));
    let b = m.centers[0] + 2;
    m.pending.insert(A, vec![a, b]);
    m.pending.insert(B, vec![b]);
    let (revenue, refunds) = m.settle([9; 32], 1, 5);
    assert_eq!(m.grid.revealed, CAP);
    assert_eq!(revenue, FEE);
    assert_eq!(refunds.iter().map(|r| r.1).sum::<u128>(), 2 * FEE);
    assert_ne!(m.plots.contains_key(&a), m.plots.contains_key(&b));
    assert!(!m.eligible(m.centers[1] + 2));
}

// Frozen SCALE bodies, shared with the independent TypeScript codec tests.
#[test]
fn v13_wire_vectors() {
    fn check<T: Encode + Decode + PartialEq + core::fmt::Debug>(value: T, hex: &str) {
        let bytes = sails_rs::hex::decode(hex).unwrap();
        assert_eq!(value.encode(), bytes);
        let mut input = bytes.as_slice();
        assert_eq!(T::decode(&mut input).unwrap(), value);
        assert!(input.is_empty());
    }
    let scope = (0u32, 1u32);
    check(
        (
            1u128,
            55909u64,
            String::from("北辰"),
            19u32,
            1u8,
            1u32,
            101u32,
            scope,
        ),
        "0100000000000000000000000000000065da00000000000018e58c97e8beb0130000000101000000650000000000000001000000",
    );
    check(
        (
            u128::MAX,
            1u64,
            vec![0u64, 55909],
            (2u64, 1u32),
            101u32,
            0u8,
            scope,
        ),
        "ffffffffffffffffffffffffffffffff010000000000000008000000000000000065da00000000000002000000000000000100000065000000000000000001000000",
    );
    check((0u32, 1u32, 42u32), "00000000010000002a000000");
    check::<Option<Receipt>>(
        Some((2, 2, 1, vec![0, 55909], 2_000_000_000_000, 0, 1)),
        "0102020100000008000000000000000065da00000000000000204aa9d101000000000000000000000000000000000000000000000000000001000000",
    );
    check::<Option<Receipt>>(None, "00");
}
