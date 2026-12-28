use crate::*;
#[test]
fn one_delivery_one_title_and_conserved_harvest() {
    let mut s = State::default();
    let mut row = (17, 1, 1, 30, 1, [10, 2]);
    assert!(s.receive(row));
    assert!(!s.buy(2, &[17], 29));
    assert!(!s.buy(2, &[17, 17], 30));
    assert!(s.buy(2, &[17], 30));
    assert!(!s.buy(1, &[17], 31));
    assert!(!s.harvest(1, 17, 0, 10, 1, 30));
    assert!(s.harvest(2, 17, 0, 10, 2, 30));
    assert!(!s.harvest(2, 17, 0, 10, 2, 30));
    assert!(!s.prepare(2, 17));
    assert!(s.harvest(2, 17, 1, 2, 1, 30));
    assert!(s.prepare(2, 17));
    assert!(s.receive(row));
    assert_eq!(s.plots[&17].wood, 8);
    assert_eq!(s.plots[&17].owner, 2);
    assert_eq!(s.delivered, [10, 2]);
    assert_eq!(s.assets.spent, [2, 1]);
    assert_eq!(s.assets.hand, [0, 0]);
    row.5[0] += 1;
    assert!(!s.receive(row));
    assert!(s.conflicts.contains_key(&17));
}

#[test]
fn every_terrain_allows_purchase_and_expiry_opens_only_unsold_stock() {
    let mut s = State::default();
    for elevation in -2..=4 {
        let id = (elevation + 2) as u64;
        let row = (id, 1, elevation, 30, 1, [2, 1]);
        assert!(s.receive(row));
        assert!(!s.harvest(1, id, 0, 2, 1, 29));
        assert!(!s.harvest(2, id, 1, 1, 1, 29));
        assert!(!s.buy(2, &[id], 29));
        assert!(s.harvest(2, id, 1, 1, 1, 30));
        assert!(!s.harvest(3, id, 1, 1, 1, 30));
        assert!(s.buy(3, &[id], 30));
        assert!(!s.harvest(2, id, 0, 2, 1, 30));
        assert!(s.harvest(3, id, 0, 2, 1, 30));
        assert!(s.receive(row));
        let p = &s.plots[&id];
        assert_eq!((p.owner, p.wood, p.ore, p.rights.revision), (3, 1, 0, 1));
    }
    assert_eq!(s.sales, 7);
}

#[test]
fn origin_open_at_delivery_and_early_sale_closes_access() {
    let mut s = State::default();
    assert!(s.receive((9, 0, 1, 0, 0, [1, 1])));
    assert!(s.harvest(4, 9, 0, 1, 1, 0));
    assert!(s.buy(5, &[9], 0));
    assert!(!s.harvest(4, 9, 1, 1, 1, 0));
    assert!(s.receive((10, 7, -2, 40, 1, [1, 2])));
    assert!(s.buy(7, &[10], 39));
    assert!(s.harvest(7, 10, 1, 2, 1, 39));
    assert!(!s.harvest(8, 10, 1, 1, 1, 40));
    s.plots.get_mut(&10).unwrap().rights.user = 8;
    assert!(s.harvest(8, 10, 1, 1, 1, 40));
}

#[test]
fn land_checks_both_lifetime_budgets_before_accepting_delivery() {
    assert_eq!(
        (continent::CAP, WOOD, ORE),
        (400_000_000, 6_400_000_000, 3_200_000_000)
    );
    let mut s = State::default();
    s.delivered = [WOOD - 1, ORE - 2];
    assert!(s.receive((4, 0, 1, 0, 0, [1, 2])));
    assert!(!s.receive((5, 0, 1, 0, 0, [1, 0])));
    assert!(!s.receive((6, 0, 1, 0, 0, [0, 1])));
    assert_eq!(s.delivered, [WOOD, ORE]);
}
