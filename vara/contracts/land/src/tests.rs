use crate::*;
#[test]
fn one_delivery_one_title_and_conserved_harvest() {
    let mut s = State::default();
    let mut row = (17, 1, true, 1, 30, 1, [10, 2]);
    assert!(s.receive(row));
    assert!(!s.buy(2, &[17], 29));
    assert!(!s.buy(2, &[17, 17], 30));
    assert!(s.buy(2, &[17], 30));
    assert!(!s.buy(1, &[17], 31));
    assert!(!s.harvest(1, 17, 0, 10, 1));
    assert!(s.harvest(2, 17, 0, 10, 2));
    assert!(!s.harvest(2, 17, 0, 10, 2));
    assert!(!s.prepare(2, 17));
    assert!(s.harvest(2, 17, 1, 2, 1));
    assert!(s.prepare(2, 17));
    assert!(s.receive(row));
    assert_eq!(s.plots[&17].wood, 8);
    assert_eq!(s.plots[&17].owner, 2);
    assert_eq!(s.delivered, [10, 2]);
    assert_eq!(s.assets.spent, [2, 1]);
    assert_eq!(s.assets.hand, [0, 0]);
    row.6[0] += 1;
    assert!(!s.receive(row));
    assert!(s.conflicts.contains_key(&17));
}
