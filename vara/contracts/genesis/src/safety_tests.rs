use super::*;
use lifecycle::{DRAIN, NOTICE};
use security::*;
use transfers::{ACCEPT, CANCEL, DECLINE, OFFER, Result};

const A: ActorId = ActorId::new([1; 32]);
const B: ActorId = ActorId::new([2; 32]);
const G: ActorId = ActorId::new([3; 32]);
const EM: ActorId = ActorId::new([4; 32]);
const GOV: ActorId = ActorId::new([5; 32]);
const WORLD: ([u8; 32], ActorId) = ([8; 32], ActorId::new([9; 32]));
const ZERO: ActorId = ActorId::zero();

fn base() -> Matrix {
    let mut m = Matrix::create([2; 32]);
    let id = m.centers[0];
    m.plots.get_mut(&id).unwrap().elevation = 1;
    assert!(m.enroll(
        A,
        1,
        (0, id, 1, 2, MessageId::zero(), String::from("A"), 1, 0)
    ));
    m
}
fn guard(m: &mut Matrix) {
    assert_eq!(
        m.guard_action(A, PROPOSE, 1, (1, 0), G, 40, 0, 5),
        Some(ZERO)
    );
    assert_eq!(m.guard_action(A, CONFIRM, 1, (1, 1), G, 40, 0, 5), None);
    assert_eq!(m.guard_action(G, CONFIRM, 1, (1, 1), G, 41, 0, 5), None);
    assert_eq!(
        m.guard_action(G, CONFIRM, 1, (1, 1), G, 40, 0, 6),
        Some(ZERO)
    );
}
fn offer(m: &mut Matrix, n: u128, now: u32) -> Result {
    m.handover_request((A, n), OFFER, 1, B, 0, now, MessageId::zero(), IDENTITY_FEE)
}
#[test]
fn guardian_cannot_reassign_or_reuse_tickets() {
    let mut m = base();
    guard(&mut m);
    assert!(!m.authorized(G, (1, 1), (1, RULE_VERSION), OFFER, 7));
    assert_eq!(offer(&mut m, 2, 7), Result::Held(1));
    assert_eq!(m.guard_action(A, PROPOSE, 1, (1, 2), ZERO, 0, 0, 9), None);
    assert_eq!(m.guard_action(B, VETO, 1, (1, 2), ZERO, 0, 1, 9), None);
    assert_eq!(m.guard_action(G, VETO, 1, (1, 2), ZERO, 0, 1, 9), Some(A));
    assert_eq!(m.receipts[&(A, 2)].5, IDENTITY_FEE);
    assert_eq!(offer(&mut m, 3, 10), Result::Held(2));
    assert_eq!(m.guard_action(G, VETO, 1, (1, 2), ZERO, 0, 1, 12), None);
    assert!(!m.authorized(B, (1, 1), (1, RULE_VERSION), ACCEPT, 49));
    assert_eq!(
        m.handover_request((B, 1), ACCEPT, 1, B, 2, 49, MessageId::zero(), 0),
        Result::Rejected
    );
    assert!(m.authorized(B, (1, 1), (1, RULE_VERSION), ACCEPT, 50));
    assert_eq!(
        m.handover_request((B, 2), ACCEPT, 1, B, 2, 50, MessageId::zero(), 0),
        Result::Paid
    );
    assert!(m.security.guards.is_empty());
    assert_eq!(m.guard_action(B, PROPOSE, 1, (1, 0), G, 40, 0, 51), None);
    assert_eq!(m.people.version(1), 2);
}
#[test]
fn replacing_or_disabling_guard_cannot_shorten_existing_delay() {
    let mut m = base();
    guard(&mut m);
    assert_eq!(
        m.guard_action(A, PROPOSE, 1, (1, 2), B, 1, 0, 10),
        Some(ZERO)
    );
    assert_eq!(m.guard_action(B, CONFIRM, 1, (1, 3), B, 1, 0, 49), None);
    assert_eq!(offer(&mut m, 2, 12), Result::Rejected);
    assert_eq!(
        m.guard_action(G, CANCEL_CHANGE, 1, (1, 3), ZERO, 0, 0, 13),
        Some(ZERO)
    );
    assert_eq!(
        m.guard_action(A, PROPOSE, 1, (1, 4), ZERO, 0, 0, 20),
        Some(ZERO)
    );
    assert_eq!(m.guard_action(A, CONFIRM, 1, (1, 5), ZERO, 0, 0, 59), None);
    assert_eq!(
        m.guard_action(A, CONFIRM, 1, (1, 5), ZERO, 0, 0, 60),
        Some(ZERO)
    );
    assert!(m.security.guards.is_empty());
    assert_eq!(m.guard_action(A, PROPOSE, 1, (1, 6), B, 301, 0, 61), None);
    assert_eq!(
        m.guard_action(A, PROPOSE, 1, (1, 6), B, 30, 0, 61),
        Some(ZERO)
    );
    assert_eq!(m.guard_action(B, CONFIRM, 1, (1, 7), B, 30, 0, 661), None);
    assert_eq!(
        m.guard_action(G, CLEANUP, 1, (1, 7), ZERO, 0, 0, 661),
        Some(ZERO)
    );
}
#[test]
fn pause_is_scoped_bounded_and_preserves_refunds() {
    let mut m = base();
    assert!(!m.lifecycle.pause(EM, 1, 2, 4, "test".into()));
    m.lifecycle.emergency = EM;
    for (module, blocks, text) in [
        (7, 4, "test"),
        (1, 121, "test"),
        (2, 4, " "),
        (3, 0, "test"),
    ] {
        assert!(!m.lifecycle.pause(EM, 1, module, blocks, text.into()));
    }
    assert!(m.lifecycle.pause(EM, 5, 3, 10, "resource".into()));
    for action in [3, 4] {
        assert!(!m.authorized(A, (1, 1), (1, 1), action, 14))
    }
    assert!(m.authorized(A, (1, 1), (1, 1), 2, 14));
    assert!(m.authorized(A, (1, 1), (1, 1), 3, 15));
    assert!(!m.lifecycle.pause(EM, 16, 3, 5, "extension".into()));
    assert_eq!(offer(&mut m, 2, 17), Result::Held(1));
    assert!(m.lifecycle.pause(EM, 18, 5, 10, "handover".into()));
    for (actor, action, allowed) in [(B, ACCEPT, false), (A, CANCEL, true), (B, DECLINE, true)] {
        assert_eq!(m.authorized(actor, (1, 1), (1, 1), action, 19), allowed);
    }
    assert!(m.lifecycle.permits(5, 19));
}
#[test]
fn only_noticed_and_reconciled_world_can_archive() {
    let mut m = base();
    let n = 10 + NOTICE;
    let proposal = [7; 32];
    assert!(!m.lifecycle.announce(GOV, 10, G, [2; 32], proposal));
    m.lifecycle.governance = GOV;
    assert!(!m.lifecycle.announce(EM, 10, G, [2; 32], proposal));
    assert!(m.lifecycle.announce(GOV, 10, G, [2; 32], proposal));
    assert_eq!(m.lifecycle.phase(n - 1), 1);
    assert!(m.authorized(A, (1, 1), (1, 1), OFFER, n - 1));
    assert_eq!(offer(&mut m, 2, n - 1), Result::Held(1));
    assert_eq!(m.lifecycle.phase(n), 2);
    assert!(m.checkpoint(WORLD).is_none());
    assert!(!m.authorized(B, (1, 1), (1, 1), ACCEPT, n));
    assert!(m.authorized(A, (1, 1), (1, 1), CANCEL, n));
    assert_eq!(
        m.handover_request((A, 3), CANCEL, 1, B, 1, n, MessageId::zero(), 0),
        Result::Refund(A)
    );
    for op in [1, 2, 3, 4, 6, 7, 8] {
        assert!(!m.lifecycle.permits(op, n))
    }
    let digest = m.checkpoint(WORLD).unwrap();
    assert!(!m.archive(GOV, WORLD, n - 1, proposal, digest));
    assert!(!m.archive(EM, WORLD, n, proposal, digest));
    assert!(!m.archive(GOV, WORLD, n, [0; 32], digest));
    assert!(!m.archive(GOV, ([1; 32], WORLD.1), n, proposal, digest));
    m.wood -= 1;
    assert_eq!(m.checkpoint(WORLD), None);
    m.wood += 1;
    assert!(m.archive(GOV, WORLD, n, proposal, digest));
    assert!(!m.archive(GOV, WORLD, n, proposal, digest));
    for op in 1..=10 {
        assert!(!m.lifecycle.permits(op, n + DRAIN))
    }
    assert_eq!(m.people.holder(1), A);
}
#[test]
fn interrupted_retirement_expires_and_proposal_cannot_replay() {
    let mut m = base();
    m.lifecycle.governance = GOV;
    assert!(m.lifecycle.announce(GOV, 5, B, [2; 32], [3; 32]));
    let end = 5 + NOTICE + DRAIN;
    assert_eq!(m.lifecycle.phase(end), 0);
    assert!(!m.lifecycle.announce(GOV, end, B, [2; 32], [3; 32]));
    assert!(m.lifecycle.permits(2, end));
    m.pending.insert(1, vec![0]);
    assert!(m.checkpoint(WORLD).is_none());
}

#[test]
fn checkpoint_distinguishes_equal_supplies_with_different_owners() {
    let mut m = base();
    let id = m.centers[0];
    assert!(m.enroll(
        B,
        1,
        (0, id, 1, 2, MessageId::zero(), String::from("B"), 1, 0)
    ));
    assert!(m.buy(1, &[id], 3));
    let original = m.checkpoint(WORLD).unwrap();
    let supply = m.supply_rows();
    // Simulate a bad import that conserved every resource but misassigned the title.
    m.plots.get_mut(&id).unwrap().owner = 2;
    assert_eq!(supply, m.supply_rows());
    assert_ne!(original, m.checkpoint(WORLD).unwrap());
}

#[test]
fn emergency_alone_cannot_install_a_successor_or_change_a_pending_deposit() {
    let mut m = base();
    m.lifecycle.emergency = EM;
    assert_eq!(offer(&mut m, 2, 5), Result::Held(1));
    let held = m.receipts[&(A, 2)].clone();
    assert!(m.lifecycle.pause(EM, 6, 5, 10, "investigate".into()));
    assert!(!m.lifecycle.announce(EM, 7, G, [2; 32], [3; 32]));
    assert!(!m.lifecycle.pause(EM, 8, 5, 10, "renew".into()));
    assert_eq!(m.receipts[&(A, 2)], held);
    assert_eq!(m.people.holder(1), A);
    assert!(m.authorized(A, (1, 1), (1, RULE_VERSION), CANCEL, 9));
    assert_eq!(
        m.handover_request((A, 3), CANCEL, 1, B, 1, 9, MessageId::zero(), 0),
        Result::Refund(A)
    );
    assert_eq!(m.receipts[&(A, 2)].5, IDENTITY_FEE);
    assert!(m.lifecycle.permits(OFFER, 16));
}

const PRICES: rules::Prices = (2 * FEE, 2 * PRICE, 3 * PRICE / 2, 2 * PRICE);
const WINDOWS: rules::Windows = (100, 10, 800);
fn revised() -> Matrix {
    let mut m = base();
    m.lifecycle.governance = GOV;
    m.lifecycle.emergency = EM;
    assert!(m.schedule_rules(WORLD, GOV, 10, [1; 32], 1, 100, PRICES, WINDOWS));
    m
}
#[test]
fn only_authorized_bounded_proposals_advance_history() {
    let mut m = base();
    assert!(!m.schedule_rules(WORLD, GOV, 10, [1; 32], 1, 100, PRICES, WINDOWS));
    m.lifecycle.governance = GOV;
    m.lifecycle.emergency = EM;
    for (sender, parent, start, amount, ttl) in [
        (EM, 1, 100, PRICE, 800),
        (GOV, 2, 100, PRICE, 800),
        (GOV, 1, 21, PRICE, 800),
        (GOV, 1, 100, PRICE + 1, 800),
        (GOV, 1, 100, PRICE, 599),
        (GOV, 1, 100, PRICE * 11, 800),
        (GOV, 1, u32::MAX, PRICE, 800),
    ] {
        assert!(!m.schedule_rules(
            WORLD,
            sender,
            10,
            [1; 32],
            parent,
            start,
            (FEE, amount, PRICE, PRICE),
            (100, 10, ttl)
        ));
    }
    assert!(m.schedule_rules(WORLD, GOV, 10, [1; 32], 1, 100, PRICES, WINDOWS));
    assert_eq!(m.rules.at(99).id, 1);
    assert_eq!(m.rules.at(100).id, 2);
    let old = m.rules.at(99);
    assert!(!m.schedule_rules(WORLD, GOV, 99, [2; 32], 1, 120, PRICES, WINDOWS));
    assert!(!m.schedule_rules(
        WORLD,
        GOV,
        100,
        [1; 32],
        2,
        120,
        old.prices(),
        old.windows()
    ));
    assert!(m.schedule_rules(
        WORLD,
        GOV,
        100,
        [2; 32],
        2,
        120,
        old.prices(),
        old.windows()
    ));
    assert_eq!(m.rules.at(120).prices(), old.prices());
    assert!(!m.authorized(A, (1, 1), (1, 1), 2, 120));
    assert!(m.authorized(A, (1, 1), (1, 3), 2, 120));
}
#[test]
fn guard_and_escrow_follow_original_offer_across_revision() {
    let mut m = revised();
    guard(&mut m);
    assert_eq!(offer(&mut m, 2, 99), Result::Held(1));
    assert!(!m.authorized(B, (1, 1), (1, 2), ACCEPT, 138));
    assert!(m.authorized(B, (1, 1), (1, 1), ACCEPT, 139));
    assert_eq!(m.expire_offer(1, None, 698), None);
    assert_eq!(m.expire_offer(1, None, 699), Some(A));
    assert_eq!(m.receipts[&(A, 2)].5, PRICE);
    assert_eq!(
        m.handover_request((A, 3), OFFER, 1, B, 0, 700, MessageId::zero(), PRICES.3),
        Result::Held(2)
    );
    assert_eq!(m.people.handovers.active(1, 700).unwrap().4, 1500);
    assert_eq!(m.people.handovers.ready[&1], 740);
    assert!(!m.authorized(B, (1, 1), (1, 1), ACCEPT, 740));
    assert_eq!(
        m.handover_request((B, 4), ACCEPT, 1, B, 2, 740, MessageId::zero(), 0),
        Result::Paid
    );
    assert_eq!(m.receipts[&(A, 3)].4, PRICES.3);
}
#[test]
fn old_round_keeps_refunds_priority_and_expiry_even_after_activation() {
    let mut m = revised();
    assert!(!m.open_round(93));
    assert!(m.open_round(92));
    assert_eq!(m.deadline, 100);
    assert_eq!(m.deadline + m.round_rules().window, 108);
    let c = m.centers[0];
    let ids = vec![c - 2, c + 2, c - 512, c + 512];
    for (id, owner) in [(1, A), (2, B)] {
        m.people.serials.insert(id, owner);
        m.pending.insert(id, ids.clone());
        m.registrations.insert(id, 2);
        m.receipts
            .insert((owner, 2), (1, 1, 1, ids.clone(), 0, 0, 1));
    }
    let mut expired = revised();
    expired.people.serials.insert(1, A);
    expired.registrations.insert(1, 2);
    expired.receipts.insert((A, 2), m.receipts[&(A, 2)].clone());
    expired.resolve(1, &ids, 0, true);
    assert_eq!(expired.receipts[&(A, 2)].5, 4 * FEE);
    let (paid, _) = m.settle([7; 32], 100, 101);
    assert_eq!(paid, 4 * FEE);
    assert_eq!(m.receipts[&(A, 2)].5 + m.receipts[&(B, 2)].5, 4 * FEE);
    for who in [A, B] {
        let r = &m.receipts[&(who, 2)];
        assert_eq!(r.4, r.3.len() as u128 * FEE);
        assert_eq!(r.4 + r.5, 4 * FEE);
    }
    let sale = ids.iter().find(|id| m.plots[id].sale).unwrap();
    assert_eq!(m.plots[sale].until, 301);
    assert_eq!(m.sale_mask(&[*sale], 300), 1);
    assert_eq!(m.sale_mask(&[*sale], 301), 0);
    assert!(m.open_round(102));
    assert_eq!(m.deadline, 112);
    assert_eq!(m.round_rules().explore, 2 * FEE);
}
