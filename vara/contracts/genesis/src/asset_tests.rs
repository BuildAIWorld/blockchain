use super::*;
use assets::*;
const A: ActorId = ActorId::new([1; 32]);
const B: ActorId = ActorId::new([2; 32]);
const WORLD: ([u8; 32], ActorId) = ([3; 32], B);

pub(super) fn base() -> (Matrix, Id) {
    let mut m = Matrix::create([4; 32]);
    let (&id, p) = m
        .plots
        .iter()
        .find(|(_, p)| is_plain(p.elevation) && p.wood >= 7 && p.ore >= 3)
        .unwrap();
    let (wood, ore) = (p.wood, p.ore);
    for who in [A, B] {
        assert!(m.enroll(
            who,
            1,
            (0, id, 1, 1, MessageId::zero(), "Name".into(), 1, 0)
        ));
    }
    assert!(!m.buy(0, &[id], 0));
    assert!(m.buy(1, &[id], 0));
    assert!(m.harvest(1, id, 0, wood, 7));
    assert!(m.harvest(1, id, 1, ore, 3));
    assert!(m.prepare(1, id));
    assert_eq!(m.inventory[&1], [5, 2]);
    assert!(m.checkpoint(WORLD).is_some());
    (m, id)
}

fn conserved(m: &Matrix) {
    for (_, total, pool, ground, held, escrow, installed, spent) in m.supply_rows() {
        assert_eq!(total, pool + ground + held + escrow + installed + spent);
    }
}

#[test]
fn cancel_and_timeout_unlock_exact_inputs_only_once() {
    let (mut m, id) = base();
    assert!(!m.estate(1, id, 2, BUILD, 3, 1));
    assert!(m.estate(1, id, 2, BUILD, 2, 1));
    assert_eq!(m.assets.escrow, [4, 2]);
    assert!(m.checkpoint(WORLD).is_none());
    assert!(!m.zone(id, 3, 1, 0, 0));
    assert!(!m.authorized(A, (1, 1), (1, RULE_VERSION), transfers::OFFER, 2));
    assert!(!m.harvest(1, id, 0, m.plots[&id].wood, 1));
    assert!(!m.estate(2, id, 3, CANCEL, 1, 2));
    assert!(!m.estate(0, id, 3, EXPIRE, 1, TTL));
    assert!(!m.estate(1, id, 3, COMPLETE, 1, 1 + TTL));
    assert!(m.estate(0, id, 3, EXPIRE, 1, 1 + TTL));
    assert!(!m.estate(0, id, 4, EXPIRE, 1, 2 + TTL));
    assert!(m.estate(1, id, 4, BUILD, 1, 2 + TTL));
    assert!(!m.estate(1, id, 5, CANCEL, 1, 2 + TTL));
    assert!(m.estate(1, id, 5, CANCEL, 2, 2 + TTL));
    assert!(m.assets.busy.is_empty());
    assert_eq!(m.inventory[&1], [5, 2]);
    conserved(&m);
    assert!(m.checkpoint(WORLD).is_some());
}

#[test]
fn jurisdiction_and_title_delivery_preserve_use_rights_and_salvage() {
    let (mut m, id) = base();
    let initial = m.plots[&id].initial;
    assert!(m.estate(1, id, 2, BUILD, 2, 1));
    assert!(m.estate(1, id, 3, COMPLETE, 1, 2));
    assert_eq!(m.assets.installed, [4, 2]);
    assert!(m.checkpoint(WORLD).is_some());
    assert!(m.zone(id, 4, 90, 1, NO_TRANSFER | NO_HARVEST));
    assert!(!m.harvest(1, id, 0, m.plots[&id].wood, 1));
    assert!(!m.estate(1, id, 5, LIST, 2, 3));
    assert!(m.zone(id, 5, 91, 1, 0));
    assert!(!m.estate(1, id, 5, LIST, 2, 3));
    assert!(m.estate(1, id, 6, LIST, 2, 3));
    assert!(!m.estate(1, id, 7, DEMOLISH, 1, 4));
    assert!(m.estate(2, id, 7, TAKE, 2, 4));
    assert!(!m.estate(2, id, 8, TAKE, 2, 4));
    assert_eq!(m.plots[&id].rights.jurisdiction, 91);
    assert_eq!(m.plots[&id].initial, initial);
    assert_eq!(m.plots[&id].rights.fixture, 1);
    assert_eq!(m.plots[&id].owner, 2);
    assert_eq!(m.plots[&id].rights.user, 1);
    assert!(!m.estate(2, id, 8, DEMOLISH, 1, 5));
    assert!(m.zone(id, 8, 91, 0, 0));
    assert!(!m.estate(1, id, 9, DEMOLISH, 1, 6));
    assert!(m.estate(2, id, 9, DEMOLISH, 1, 6));
    assert!(!m.estate(2, id, 10, DEMOLISH, 1, 7));
    assert_eq!(m.inventory[&1], [1, 0]);
    assert_eq!(m.inventory[&2], [3, 1]);
    assert_eq!(m.assets.spent, [3, 2]);
    conserved(&m);
    assert!(m.checkpoint(WORLD).is_some());
    m.assets.spent[1] -= 1;
    assert!(m.checkpoint(WORLD).is_none());
}

#[test]
fn changed_buyer_controller_invalidates_delivery() {
    let (mut m, id) = base();
    assert!(m.estate(1, id, 2, LIST, 2, 1));
    let new = ActorId::new([4; 32]);
    assert_eq!(
        m.handover_request(
            (B, 2),
            transfers::OFFER,
            2,
            new,
            0,
            1,
            MessageId::zero(),
            IDENTITY_FEE
        ),
        transfers::Result::Held(1)
    );
    assert_eq!(
        m.handover_request(
            (new, 1),
            transfers::ACCEPT,
            2,
            new,
            1,
            2,
            MessageId::zero(),
            0
        ),
        transfers::Result::Paid
    );
    assert!(!m.estate(2, id, 3, TAKE, 1, 2));
    assert!(m.estate(1, id, 3, CANCEL, 1, 2));
    assert_eq!(m.plots[&id].owner, 1);
}

#[test]
fn partial_refund_failed_enqueue_and_no_double_pay() {
    let mut f = funds::Funds::default();
    let key = (A, 55);
    let msg = MessageId::new([7; 32]);
    f.open(key, msg, 2, 3 * FEE);
    assert_eq!(f.pending, 3 * FEE);
    assert!(!f.attempt(key, 0, 3, |_, _| core::panic!()));
    f.finish(key, &(1, 2, 1, vec![12], FEE, 2 * FEE, 1), B, msg, 4);
    assert_eq!(f.locked, FEE);
    assert_eq!(f.due, 2 * FEE);
    assert!(!f.attempt(key, 0, 4, |_, _| None));
    assert!(f.balanced());
    assert!(f.attempt(key, 0, 5, |to, amount| {
        assert_eq!((to, amount), (A, 2 * FEE));
        Some(msg)
    }));
    assert!(!f.attempt(key, 0, 6, |_, _| core::panic!()));
    assert_eq!(f.orders[&key].payments[0].attempts, 2);
    assert_eq!(f.refunded, 2 * FEE);
    assert_eq!(f.due, 0);
    for (action, state, paid) in [(6, 2, PRICE), (7, 3, 0), (2, 2, PRICE), (1, 3, 0)] {
        let key = (A, action as u128);
        f.open(key, msg, 6, PRICE);
        f.finish(
            key,
            &(action, state, 1, vec![], paid, PRICE - paid, 1),
            B,
            msg,
            7,
        );
        assert!(f.attempt(key, 0, 7, |to, amount| {
            assert_eq!(
                (to, amount),
                if paid == 0 {
                    (A, PRICE)
                } else {
                    (B, PRICE / 2)
                }
            );
            Some(msg)
        }));
        assert!(f.balanced());
    }
    assert_eq!(
        (f.sent, f.locked, f.refunded),
        (PRICE, PRICE + FEE, 2 * PRICE + 2 * FEE)
    );
}

#[test]
fn holding_land_across_jurisdictions_keeps_each_plot_independent() {
    let (mut m, id) = base();
    let other = *m.plots.keys().find(|p| **p != id).unwrap();
    assert!(m.buy(2, &[other], 1));
    assert!(m.zone(other, 1, 11, 0, NO_TRANSFER));
    let untouched = m.plots[&other].clone();
    assert!(m.zone(id, 2, 22, 0, 0));
    assert!(m.estate(1, id, 3, LIST, 2, 1));
    assert!(m.estate(2, id, 4, TAKE, 1, 2));
    assert_eq!(m.plots[&id].rights.jurisdiction, 22);
    assert_eq!(m.plots[&id].owner, 2);
    assert_eq!(m.plots[&other], untouched);
    assert_eq!(m.inventory[&1], [5, 2]);
    assert!(m.checkpoint(WORLD).is_some());
}

#[test]
#[should_panic(expected = "order.closed.is_none()")]
fn cannot_close_the_same_deposit_twice() {
    let mut f = funds::Funds::default();
    let key = (A, 1);
    let msg = MessageId::new([7; 32]);
    f.open(key, msg, 1, FEE);
    let r = (1, 3, 1, vec![], 0, FEE, 1);
    f.finish(key, &r, B, msg, 2);
    f.finish(key, &r, B, msg, 3);
}

#[test]
fn unpaid_refund_blocks_retirement_until_enqueued() {
    let (mut m, _) = base();
    let key = (A, 2);
    let msg = MessageId::new([1; 32]);
    m.funds.open(key, msg, 2, FEE);
    assert!(m.checkpoint(WORLD).is_none());
    let r = (1, 3, 1, vec![], 0, FEE, 1);
    m.receipts.insert(key, r.clone());
    m.funds.finish(key, &r, B, msg, 3);
    assert!(m.checkpoint(WORLD).is_none());
    assert!(m.funds.attempt(key, 0, 4, |_, _| Some(msg)));
    assert!(m.checkpoint(WORLD).is_some());
}
