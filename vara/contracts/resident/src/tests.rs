use super::{decision::Journal, delivery::Deliveries, obligation::*};
use sails_rs::prelude::ActorId;
fn id(v: u8) -> ActorId {
    ActorId::new([v; 32])
}
fn ticket() -> Ticket {
    (
        (id(1), 1),
        (id(2), id(3), id(4), 1),
        (1, 1, 1, 1, 10, 42),
        [6; 32],
    )
}

#[test]
fn timeout_cannot_undo_commit_and_retries_cannot_pay_twice() {
    let mut origin = Journal::default();
    let mut target = Deliveries::default();
    let t = ticket();
    assert!(origin.reserve(t, t.1, 1));
    assert!(!origin.reserve(t, t.1, 1));
    let mut next = t;
    next.0.1 += 1;
    assert!(!origin.reserve(next, t.1, 1));
    assert_eq!(
        target.receive(t, PREPARE, t.1, 2, true, || panic!()),
        Some(PREPARE)
    );
    assert!(origin.acknowledge(t, PREPARE, 9, true));
    assert!(!origin.expire(t.0, 10));
    assert!(!origin.acknowledge(t, ABORTED, 11, false));
    let mut count = 0;
    for phase in [COMMIT, PREPARE, COMMIT, CANCEL] {
        assert_eq!(
            target.receive(t, phase, t.1, 12, false, || count += 1),
            Some(APPLIED)
        );
    }
    assert_eq!(count, 1);
    assert!(origin.acknowledge(t, APPLIED, 13, false));
    assert!(!origin.pay(t.0, id(7), |_, _| false));
    assert!(origin.pending(1));
    assert!(origin.pay(t.0, id(7), |who, value| (who, value) == (id(7), 42)));
    assert!(!origin.pending(1));
    assert!(!origin.pay(t.0, id(7), |_, _| panic!()));
    assert!(!origin.reserve(t, t.1, 2));
    assert!(origin.reserve(next, t.1, 3));
}

#[test]
fn timeout_and_stop_require_explicit_abort_before_refund() {
    for prepared in [true, false] {
        let mut origin = Journal::default();
        let mut target = Deliveries::default();
        let t = ticket();
        assert!(origin.reserve(t, t.1, 1));
        assert!(!origin.expire(t.0, 9));
        if prepared {
            assert_eq!(
                target.receive(t, PREPARE, t.1, 3, true, || panic!()),
                Some(PREPARE)
            );
            assert!(origin.acknowledge(t, PREPARE, 4, false));
        } else {
            assert!(origin.expire(t.0, 10));
        }
        assert!(!origin.pay(t.0, id(7), |_, _| panic!()));
        assert!(origin.pending(1));
        for phase in [CANCEL, PREPARE, COMMIT, CANCEL] {
            assert_eq!(
                target.receive(t, phase, t.1, 11, true, || panic!()),
                Some(ABORTED)
            );
        }
        assert!(origin.acknowledge(t, ABORTED, 12, true));
        assert!(origin.pay(t.0, id(7), |who, value| (who, value) == (id(1), 42)));
        assert!(!origin.pending(1));
        assert!(!origin.acknowledge(t, APPLIED, 13, true));
    }
}

#[test]
fn reject_foreign_generation_conflicts_and_unprepared_commit() {
    let t = ticket();
    let mut origin = Journal::default();
    let mut target = Deliveries::default();
    assert!(!origin.reserve(t, t.1, 10));
    assert!(origin.reserve(t, t.1, 1));
    assert_eq!(target.receive(t, COMMIT, t.1, 1, true, || panic!()), None);
    assert_eq!(
        target.receive(t, PREPARE, t.1, 1, true, || panic!()),
        Some(PREPARE)
    );
    for field in 0..11 {
        let mut bad = t;
        match field {
            0 => bad.1.0 = id(10),
            1 => bad.1.1 = id(10),
            2 => bad.1.2 = id(10),
            3 => bad.1.3 += 1,
            4 => bad.2.0 += 1,
            5 => bad.2.1 += 1,
            6 => bad.2.2 += 1,
            7 => bad.2.3 += 1,
            8 => bad.2.4 += 1,
            9 => bad.2.5 += 1,
            _ => bad.3 = [8; 32],
        }
        assert_eq!(target.receive(bad, COMMIT, t.1, 5, true, || panic!()), None);
        assert!(!origin.acknowledge(bad, PREPARE, 5, true));
    }
    assert!(origin.acknowledge(t, PREPARE, 10, true));
    assert_eq!(origin.rows[&t.0].1, CANCEL);
}

#[test]
fn every_target_must_close_the_same_epoch_before_handover() {
    use super::permits::*;
    let route = ticket().1;
    let mut grant = (route, 1, id(1), 1, 1, 2, 1);
    let mut gate = Gate::default();
    let action = (1, 1, 1, 2, 1);
    assert!(!gate.apply(grant, route, id(1)));
    assert!(gate.apply(grant, route, route.1));
    assert!(gate.use_once(id(1), action));
    assert!(gate.apply(grant, route, route.1));
    assert!(!gate.use_once(id(1), action));
    assert!(!gate.use_once(id(1), (1, 1, 1, 2, 2)));
    let old = grant;
    grant.4 = 2;
    grant.6 = 0;
    let mut other = grant;
    other.0.2 = id(9);
    let mut fence = Barrier::close(&[grant, other]);
    assert!(!fence.ack(route.2, old, false));
    assert!(!fence.ack(route.2, other, false));
    assert!(gate.apply(grant, route, route.1));
    assert!(!gate.apply(old, route, route.1));
    assert!(fence.ack(route.2, grant, false));
    assert!(!fence.ack(route.2, grant, false));
    assert!(!fence.ready());
    assert!(fence.ack(id(9), other, true));
    assert!(!fence.ready());
    let mut retry = grant;
    retry.4 += 1;
    other.4 += 1;
    let mut second = Barrier::close(&[retry, other]);
    assert!(!second.ack(route.2, grant, false));
    assert!(second.ack(id(9), other, false));
    assert!(second.ack(route.2, retry, false));
    assert!(second.ready());
    let back = (route, 1, id(1), 3, 7, 2, 1);
    assert!(gate.apply(back, route, route.1));
    assert!(!gate.use_once(id(1), action));
    assert!(gate.use_once(id(1), (1, 3, 7, 2, 1)));
}
