use crate::*;

#[test]
#[ignore = "read World export from WORLD_REGION_ROWS"]
fn verify_dense_delivery() {
    use std::io::{BufReader, Read};
    let file = std::fs::File::open(std::env::var_os("WORLD_REGION_ROWS").unwrap()).unwrap();
    assert_eq!(file.metadata().unwrap().len(), 1024 * 1024 * 46);
    let mut input = BufReader::new(file);
    let mut s = State::default();
    let mut facts = Facts::default();
    let mut issued = (0u64, [0u64; 2]);
    let mut example = None;
    let mut digest = Blake2s256::new();
    for y in 0..1024 {
        for x in 0..1024 {
            let mut row = [0u8; 46];
            input.read_exact(&mut row).unwrap();
            digest.update(row);
            let id = to_key((x, y));
            let (who, until, round, stock, elevation) =
                <(u64, u32, u32, [u8; 2], i8)>::decode(&mut &row[..]).unwrap();
            let parcel = (id, who, elevation, until, round, stock.map(u32::from));
            let bytes = [row[..23].try_into().unwrap(), row[23..].try_into().unwrap()];
            let facts = Facts::parse(&[id], vec![(id, bytes)]).unwrap();
            assert_eq!(facts.get(id).unwrap().4, parcel.5);
            assert_eq!(s.assets.remaining(id, parcel.5), parcel.5);
            issued.0 += 1;
            for i in 0..2 {
                issued.1[i] += u64::from(stock[i]);
            }
            if stock[0] > 0 && round > 0 {
                example = Some(parcel);
            }
        }
        assert!(s.checkpoint(issued));
        assert!(s.checkpoint(issued));
    }
    assert_eq!(issued, (1_048_576, [10714525, 4279643]));
    assert!(s.titles.is_empty() && s.assets.ground.is_empty());
    let hash = sails_rs::hex::encode(digest.finalize());
    assert_eq!(
        hash,
        "bef7dfb5702afecbc3987ea6bb0decf7425f3177f0fb3b546676a76bc3b9dfb6"
    );
    println!(
        "checkpoint={} stock={:?} hash={hash}",
        s.issued.encoded_size(),
        issued.1
    );
    let parcel = example.unwrap();
    let (id, _, _, until, _, [wood, ore]) = parcel;
    assert!(facts.insert(parcel));
    assert!(s.buy(&facts, 2, &[id], until));
    assert!(s.harvest(&facts, 2, id, 0, wood, 1, until));
    assert!(s.checkpoint(issued));
    assert_eq!(
        (s.titles.len(), s.title_at(id).owner, s.assets.ground[&id]),
        (1, 2, [wood - 1, ore])
    );
    assert_eq!(s.issued, issued);
}

#[test]
fn one_delivery_one_title_and_conserved_harvest() {
    let mut s = State::default();
    let mut facts = Facts::default();
    let mut row = (17, 1, 1, 30, 1, [10, 2]);
    assert!(s.checkpoint((1, [10, 2])));
    assert!(facts.insert(row));
    assert!(!s.buy(&facts, 2, &[17], 29));
    assert!(!s.buy(&facts, 2, &[17, 17], 30));
    assert!(s.buy(&facts, 2, &[17], 30));
    assert!(!s.buy(&facts, 1, &[17], 31));
    assert!(!s.harvest(&facts, 1, 17, 0, 10, 1, 30));
    assert!(s.harvest(&facts, 2, 17, 0, 10, 2, 30));
    assert!(!s.harvest(&facts, 2, 17, 0, 10, 2, 30));
    assert!(!s.prepare(&facts, 2, 17));
    assert!(s.harvest(&facts, 2, 17, 1, 2, 1, 30));
    assert!(s.prepare(&facts, 2, 17));
    assert!(facts.insert(row));
    assert_eq!(s.assets.ground[&17][0], 8);
    assert_eq!(s.titles[&17].owner, 2);
    assert_eq!(s.issued.1, [10, 2]);
    assert_eq!(s.assets.spent, [2, 1]);
    assert_eq!(
        s.supply_rows(),
        vec![(0, 10, 8, 0, 0, 0, 2), (1, 2, 1, 0, 0, 0, 1)]
    );
    assert_eq!(s.assets.hand, [0, 0]);
    row.5[0] += 1;
    assert!(!facts.insert(row));
    assert_eq!(facts.get(17).unwrap().4, [10, 2]);
}

#[test]
fn every_terrain_allows_purchase_and_expiry_opens_only_unsold_stock() {
    let mut s = State::default();
    let mut facts = Facts::default();
    for elevation in -2..=4 {
        let id = (elevation + 2) as u64;
        let row = (id, 1, elevation, 30, 1, [2, 1]);
        assert!(facts.insert(row));
        assert!(s.checkpoint((id + 1, [2 * (id + 1), id + 1])));
        assert!(!s.harvest(&facts, 1, id, 0, 2, 1, 29));
        assert!(!s.harvest(&facts, 2, id, 1, 1, 1, 29));
        assert!(!s.buy(&facts, 2, &[id], 29));
        assert!(s.harvest(&facts, 2, id, 1, 1, 1, 30));
        assert!(!s.harvest(&facts, 3, id, 1, 1, 1, 30));
        assert!(s.buy(&facts, 3, &[id], 30));
        assert!(!s.harvest(&facts, 2, id, 0, 2, 1, 30));
        assert!(s.harvest(&facts, 3, id, 0, 2, 1, 30));
        assert!(facts.insert(row));
        let p = &s.titles[&id];
        assert_eq!(
            (p.owner, s.assets.ground[&id], p.rights.revision),
            (3, [1, 0], 1)
        );
    }
    assert_eq!(s.sales, 7);
}

#[test]
fn origin_open_at_delivery_and_early_sale_closes_access() {
    let mut s = State::default();
    let mut facts = Facts::default();
    assert!(facts.insert((9, 0, 1, 0, 0, [1, 1])));
    assert!(!s.harvest(&facts, 4, 9, 0, 1, 1, 0));
    assert!(s.assets.ground.is_empty());
    assert_eq!(s.assets.extracted, [0, 0]);
    assert!(s.checkpoint((1, [1, 1])));
    assert!(s.harvest(&facts, 4, 9, 0, 1, 1, 0));
    assert!(s.buy(&facts, 5, &[9], 0));
    assert!(!s.harvest(&facts, 4, 9, 1, 1, 1, 0));
    assert!(facts.insert((10, 7, -2, 40, 1, [1, 2])));
    assert!(s.checkpoint((2, [2, 3])));
    assert!(s.buy(&facts, 7, &[10], 39));
    assert!(s.harvest(&facts, 7, 10, 1, 2, 1, 39));
    assert!(!s.harvest(&facts, 8, 10, 1, 1, 1, 40));
    s.titles.get_mut(&10).unwrap().rights.user = 8;
    assert!(s.harvest(&facts, 8, 10, 1, 1, 1, 40));
}

#[test]
fn delivery_validates_cumulative_and_incremental_yields() {
    let mut s = State::default();
    assert!(s.checkpoint((1, [2, 1])));
    assert!(s.checkpoint((3, [7, 5])));
    assert!(s.checkpoint((1, [2, 1])));
    assert!(!s.checkpoint((3, [7, 6])));
    assert!(!s.checkpoint((2, [8, 4])));
    assert!(!s.checkpoint((4, [7, 4])));
    assert!(!s.checkpoint((4, [41, 5])));
    assert!(!s.checkpoint((4, [7, 26])));
    assert!(!s.checkpoint((continent::CAP + 1, [7, 5])));
    assert_eq!(s.issued, (3, [7, 5]));
    assert!(s.checkpoint((4, [40, 25])));
    assert!(!s.checkpoint((3, [6, 5])));
    assert!(!s.checkpoint((0, [1, 0])));
    assert!(s.checkpoint((4, [40, 25])));
    assert!(s.checkpoint((continent::CAP, [7_000_000_000, 4_000_000_000])));
    assert!(s.checkpoint((4, [40, 25])));
    assert_eq!(s.issued.1, [7_000_000_000, 4_000_000_000]);
}

#[test]
fn unmodified_land_has_no_rights_row_and_replay_cannot_refill_it() {
    let mut state = State::default();
    let mut facts = Facts::default();
    let row = (0, 3, -1, 16, 4, [1, 2]);
    assert!(!facts.insert((1 << 40, 3, -1, 16, 4, [1, 2])));
    assert!(facts.insert(row));
    assert_eq!((0u64, facts.get(0).unwrap()).encode(), row.encode());
    assert!(state.checkpoint((1, [1, 2])));
    assert!(!state.harvest(&facts, 3, 0, 0, 1, 1, 15));
    assert!(!state.buy(&facts, 4, &[0], 15));
    assert!(!state.prepare(&facts, 4, 0));
    assert!(state.titles.is_empty());
    assert_eq!(state.assets.remaining(0, row.5)[0], 1);
    assert!(state.harvest(&facts, 4, 0, 0, 1, 1, 16));
    assert!(facts.insert(row));
    assert_eq!(state.assets.remaining(0, row.5)[0], 0);
    assert!(state.buy(&facts, 4, &[0], 16));
    assert_eq!(state.titles.len(), 1);
    assert_eq!(state.assets.remaining(0, row.5)[0], 0);
    assert!(!facts.insert((0, 3, -1, 16, 5, [1, 2])));
    assert_eq!(facts.get(0).unwrap().3, 4);
    assert_eq!(state.touched, 1);
}

#[test]
#[ignore = "real allocations for five activity profiles and one full region"]
fn regional_ledger_load() {
    for mode in ["open", "partial", "sold", "public", "both", "residents"] {
        let mut s = State::default();
        for n in 1..=1_048_576u64 {
            let k = to_key((((n - 1) % 1024) as i32, ((n - 1) / 1024) as i32));
            let mut facts = Facts::default();
            assert!(facts.insert((k, 1, 1, 30, 1, [10, 2])));
            assert!(s.checkpoint((n, [n * 10, n * 2])));
            let active = mode != "partial" || n % 10 == 1;
            let token = if mode == "residents" { n } else { 1 };
            let sold = !matches!(mode, "open" | "public");
            let harvested = !matches!(mode, "open" | "sold");
            if active && sold {
                assert!(s.buy(&facts, token, &[k], 30));
            }
            if active && harvested {
                assert!(s.harvest(&facts, token, k, 0, 10, 1, 30));
                assert!(s.checkpoint(s.issued));
                assert_eq!(s.assets.remaining(k, [10, 2]), [9, 2]);
            }
            if [1, 10_000, 100_000, 1_000_000, 1_048_576].contains(&n) {
                let rows = if mode == "partial" { n.div_ceil(10) } else { n };
                assert_eq!(s.titles.len() as u64, rows * u64::from(sold));
                assert_eq!(s.assets.ground.len() as u64, rows * u64::from(harvested));
                assert_eq!(s.assets.extracted, [rows * u64::from(harvested), 0]);
                assert_eq!(s.touched, rows * u64::from(sold || harvested));
                for (_, total, ground, hand, escrow, installed, spent) in s.supply_rows() {
                    assert_eq!(total, ground + hand + escrow + installed + spent);
                }
                println!(
                    "{mode} delivered={n} titles={} ground={} balances={}",
                    s.titles.encoded_size(),
                    s.assets.ground.encoded_size(),
                    s.assets.inventory.encoded_size()
                );
            }
        }
    }
}
