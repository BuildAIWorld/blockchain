use super::*;
fn a(n: u8) -> ActorId {
    ActorId::new([n; 32])
}
fn new() -> Polity {
    solo([a(2), a(3)])
}
fn solo(committee: [ActorId; 2]) -> Polity {
    Polity::new(
        a(1),
        committee,
        a(8),
        a(7),
        [7; 32],
        [13; 32],
        (6, 100, 16, 60),
    )
}
const WORLD_KEY: (Hash, ActorId, ActorId) =
    ([15; 32], ActorId::new([10; 32]), ActorId::new([14; 32]));
#[test]
fn approvals_cannot_be_stockpiled_to_block_civic_handover() {
    let mut p = new();
    let id = p.open(WORLD_KEY, GRANT, [9; 32], 1, false).unwrap();
    let (saved, bytes) = p.archive.get(&1).unwrap();
    assert_eq!(saved, &id);
    assert_eq!(&Hasher::digest(bytes)[..], &id);
    p.delivery = 20;
    assert!(!p.motions[&id].live(&p, 20));
    assert!(p.open(WORLD_KEY, GRANT, [9; 32], 19, false).is_none());
    let fresh = p.open(WORLD_KEY, GRANT, [9; 32], 20, false).unwrap();
    assert_ne!(fresh, id);
    assert!(p.motions[&fresh].live(&p, 20));
    assert_eq!(p.archive[&1].0, id);
}
#[test]
fn authority_and_scope_are_bound_even_when_members_overlap() {
    let mut p = new();
    let id = p.open(WORLD_KEY, GRANT, [9; 32], 10, false).unwrap();
    assert_ne!(
        id,
        new().open(WORLD_KEY, GRANT, [8; 32], 10, false).unwrap()
    );
    assert_ne!(
        id,
        new()
            .open(([99; 32], a(10), a(14)), GRANT, [9; 32], 10, false)
            .unwrap()
    );
    let mut m = p.motions[&id].clone();
    for other in [2, 3, 10, 11, 12] {
        assert!(!m.sign(&p, a(other), 3, 11));
    }
    assert!(!m.sign(&p, a(1), 0, 11));
    assert!(!m.sign(&p, a(1), 3, 110));
    assert!(m.sign(&p, a(1), 3, 11));
    assert_eq!(m.ready, 17);
    assert!(!m.sign(&p, a(1), 3, 15));
    assert!(m.live(&p, 109));
    assert!(!m.live(&p, 110));
    assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 11, true).is_none());
    assert!(p.open(WORLD_KEY, 4, [9; 32], 11, false).is_none());
}
#[test]
fn concurrent_handoffs_do_not_revive_or_steal_the_other_office() {
    let mut p = new();
    assert_eq!(p.schedule(a(20), TECH, a(20), 1, false, 1), None);
    assert_eq!(p.schedule(a(1), TECH, a(2), 1, false, 1), None);
    assert_eq!(p.schedule(a(1), 0, a(20), 1, false, 1), None);
    let id = p.schedule(a(1), TECH, a(20), 1, true, 1).unwrap();
    assert_eq!(p.schedule(a(1), TECH, a(21), 1, false, 2), None);
    let rival = p.schedule(a(1), WORLD, a(20), 1, false, 2).unwrap();
    assert!(!p.finish(a(20), TECH, id, true, 3));
    assert!(!p.finish(a(30), TECH, id, false, 6));
    assert!(!p.finish(a(30), WORLD, id, false, 7));
    assert!(p.finish(a(30), TECH, id, false, 7));
    assert_eq!(p.epoch, 2);
    assert_eq!(p.changes[&rival].result, 3);
    assert!(p.changes[&id].resign);
    assert!(!p.finish(a(30), TECH, id, false, 8));
    assert_eq!(p.schedule(a(1), TECH, a(21), 2, false, 8), None);
    let second = p.schedule(a(20), TECH, a(21), 2, false, 8).unwrap();
    assert!(p.finish(a(30), TECH, second, false, 14));
    assert!(!p.finish(a(30), WORLD, rival, false, 15));
    assert_eq!(p.leader, a(1));
}
#[test]
fn leader_change_preserves_founder_and_fences_old_proposals() {
    let mut p = new();
    let stale = p.open(WORLD_KEY, GRANT, [7; 32], 1, false).unwrap();
    let id = p.schedule(a(1), WORLD, a(20), 1, false, 1).unwrap();
    assert!(p.finish(a(1), WORLD, id, true, 2));
    assert_eq!(p.changes[&id].result, 2);
    let next = p.schedule(a(1), WORLD, a(22), 1, true, 2).unwrap();
    assert!(!p.finish(a(3), WORLD, id, false, 9));
    assert!(p.finish(a(3), WORLD, next, false, 9));
    assert_eq!(
        (p.leader, p.leader_epoch, p.founder, p.tech),
        (a(22), 2, a(1), a(1))
    );
    assert!(!p.motions[&stale].live(&p, 10));
    let fresh = p.open(WORLD_KEY, GRANT, [7; 32], 10, false).unwrap();
    let mut m = p.motions[&fresh].clone();
    assert!(!m.sign(&p, a(1), 3, 10));
    assert!(!m.sign(&p, a(1), WORLD, 10));
    assert!(m.sign(&p, a(1), TECH, 10));
    assert!(m.sign(&p, a(22), WORLD, 10));
    assert!(m.quorum());
    p.stage = 2;
    assert!(p.office(WORLD).is_none());
    assert_eq!(p.schedule(a(22), WORLD, a(30), 2, false, 11), None);
}
#[test]
fn handoff_expiry_and_delivery_use_exclusive_upper_bounds() {
    let mut p = new();
    let id = p.schedule(a(1), TECH, a(20), 1, false, 1).unwrap();
    assert!(!p.finish(a(3), TECH, id, false, 101));
    assert_eq!(p.status(&p.changes[&id], 101), 3);
    let next = p.schedule(a(1), TECH, a(20), 1, false, 102).unwrap();
    p.delivery = 120;
    assert!(!p.finish(a(3), TECH, next, false, 119));
    assert!(p.finish(a(3), TECH, next, false, 120));
    assert_eq!(p.stage, 1);
}
#[test]
fn empty_committee_cannot_receive_authority() {
    let mut p = solo([ActorId::zero(); 2]);
    p.enrollment.insert(1, (a(20), 1, 1, 300));
    p.enrollment.insert(2, (a(21), 1, 1, 300));
    for (token, actor) in [(1, 20), (2, 21)] {
        assert!(!p.cast(1, 0, [0; 32], token, a(actor), 1, 10));
    }
    assert_eq!(p.stage, 1);
    assert!(p.ballots.is_empty());
    for action in [GRANT, REVOKE] {
        if action == REVOKE {
            p.manifest = [9; 32];
        }
        let id = p.open(WORLD_KEY, action, [9; 32], 10, false).unwrap();
        let mut m = p.motions[&id].clone();
        assert!(!m.sign(&p, ActorId::zero(), WORLD, 11));
        assert!(m.sign(&p, a(1), WORLD, 11));
        assert_eq!(m.quorum(), action == REVOKE);
        if action == GRANT {
            assert!(m.sign(&p, a(1), TECH, 12));
            assert!(m.quorum());
        }
    }
    assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 13, true).is_none());
}
#[test]
#[should_panic]
fn half_populated_committee_rejected() {
    solo([a(2), ActorId::zero()]);
}
#[test]
fn committee_requires_both_seats_and_only_grants_need_review() {
    let mut p = new();
    p.stage = 2;
    for action in [GRANT, REVOKE] {
        if action == REVOKE {
            p.manifest = [9; 32];
        }
        let id = p.open(WORLD_KEY, action, [9; 32], 10, false).unwrap();
        let mut m = p.motions[&id].clone();
        assert!(!m.sign(&p, a(1), WORLD, 11));
        assert!(m.sign(&p, a(2), WORLD, 11));
        assert!(!m.sign(&p, a(2), WORLD, 12));
        assert!(!m.quorum());
        assert!(m.sign(&p, a(3), WORLD, 13));
        assert_eq!(m.quorum(), action == REVOKE);
        if action == GRANT {
            assert!(m.sign(&p, a(1), TECH, 14));
            assert!(m.quorum());
        }
    }
    assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 15, true).is_none());
}
#[test]
fn stage_is_never_time_driven_and_control_versions_are_not_votes() {
    let mut p = new();
    let stale = p.open(WORLD_KEY, GRANT, [7; 32], 1, false).unwrap();
    assert!(!p.cast(1, 1000, [0; 32], 1, a(2), 1, 60001));
    assert_eq!(p.stage, 1);
    p.enrollment.insert(1, (a(2), 3, 1, 300));
    p.enrollment.insert(2, (a(3), 1, 1, 300));
    p.enrollment.insert(3, (a(3), 1, 1, 59));
    let ballot = [0; 32];
    for (id, who, v, t) in [(1, 2, 3, 6), (1, 2, 2, 8), (2, 2, 1, 9), (3, 3, 1, 11)] {
        assert!(!p.cast(1, 0, ballot, id, a(who), v, t));
    }
    assert!(p.cast(1, 0, ballot, 1, a(2), 3, 12));
    assert!(!p.cast(1, 0, ballot, 1, a(2), 3, 13));
    assert!(!p.cast(1, 0, ballot, 2, a(3), 1, 60));
    assert!(p.cast(1, 1, ballot, 2, a(3), 1, 61));
    assert_eq!(p.stage, 1);
    assert!(p.cast(1, 1, ballot, 1, a(2), 3, 62));
    assert!(!p.motions[&stale].live(&p, 63));
    assert!(!p.cast(1, 1, ballot, 1, a(2), 3, 63));
    assert!(p.cast(2, 1, ballot, 2, a(3), 1, 64));
    assert!(p.cast(2, 1, ballot, 1, a(2), 3, 65));
    assert!(!p.cast(3, 1, ballot, 2, a(3), 1, 66));
    assert_eq!((p.stage, p.epoch), (3, 1));
    p.manifest = [7; 32];
    let id = p.open(WORLD_KEY, REPLACE, [7; 32], 70, true).unwrap();
    assert!(p.cast(3, 0, id, 1, a(2), 3, 71));
    assert!(p.cast(3, 0, id, 2, a(3), 1, 72));
    let mut replacement = p.motions[&id].clone();
    assert!(!replacement.quorum());
    assert!(!replacement.sign(&p, a(1), 3, 73));
    assert!(replacement.sign(&p, a(1), TECH, 74));
    assert_eq!(replacement.ready, 80);
}

#[test]
fn capacity_proposal_binds_limits_quorum_notice_and_epoch() {
    let mut p = new();
    let mut subject = [0; 32];
    subject[..15].copy_from_slice(&(1u32, 70u32, limits::HARD).encode());
    assert!(p.open(WORLD_KEY, LIMITS, subject, 1, false).is_none());
    p.stage = 2;
    for (index, value) in [
        (8, 21),
        (9, 65),
        (10, 9),
        (11, 1),
        (12, 0),
        (13, 1),
        (14, 0),
        (15, 1),
    ] {
        let mut invalid = subject;
        invalid[index] = value;
        assert!(p.open(WORLD_KEY, LIMITS, invalid, 1, false).is_none());
    }
    let hash = p.open(WORLD_KEY, LIMITS, subject, 1, false).unwrap();
    let mut m = p.motions[&hash].clone();
    assert!(m.sign(&p, a(2), WORLD, 2));
    assert!(!m.sign(&p, a(2), WORLD, 2));
    assert!(m.sign(&p, a(3), WORLD, 2));
    assert!(!m.quorum());
    assert!(m.sign(&p, a(1), TECH, 3));
    assert!(m.quorum());
    assert_eq!(m.ready, 9);
    assert!(!m.live(&p, m.until));
    p.leader_epoch += 1;
    assert!(!m.live(&p, 10));
    p.stage = 3;
    let hash = p.open(WORLD_KEY, LIMITS, subject, 10, false).unwrap();
    let mut m = p.motions[&hash].clone();
    assert!(m.sign(&p, a(1), TECH, 10));
    p.motions.insert(hash, m);
    for token in [4u64, 5] {
        let who = a(token as u8);
        p.enrollment.insert(token, (who, 1, 1, 250));
        assert!(p.cast(3, 0, hash, token, who, 1, 12));
        assert!(!p.cast(3, 0, hash, token, who, 1, 13));
    }
    let m = &p.motions[&hash];
    assert!(m.quorum());
    assert_eq!(m.ready, 18);
    assert_eq!(
        limit_terms(m.manifest),
        Some((1, 70, (20, 64, 8, 1024, 4096)))
    );
    assert_eq!(p.manifest, [0; 32]);
}

// Exercise the actual service branch with an in-memory clock and outbox.
// There is no second deployment or irreversible change of the DEV charter.
#[allow(dead_code)]
mod execution {
    include!("decisions.rs");

    pub struct Council {
        binding: Binding,
        polity: cell::RefCell<Polity>,
        now: cell::Cell<u32>,
    }

    impl Council {
        fn clean(&self) -> u32 {
            self.now.get()
        }
        fn reserved(&self, _: ActorId) -> bool {
            unreachable!()
        }
    }

    std::thread_local! {
        static OUTBOX: cell::RefCell<Vec<(ActorId, Header, Vec<u8>)>> = Default::default();
    }
    fn dispatch(to: ActorId, header: Header, args: impl Encode) -> bool {
        OUTBOX.with(|log| log.borrow_mut().push((to, header, args.encode())));
        true
    }

    #[test]
    fn committee_and_residents_execute_only_the_reviewed_terms_once() {
        for stage in [2, 3] {
            let mut p = new();
            p.stage = stage;
            let values = (14u8, 58u8, 7u8, 1024u16, 4096u16);
            let mut subject = [0; 32];
            subject[..15].copy_from_slice(&(3u32, 80u32, values).encode());
            let hash = p.open(WORLD_KEY, LIMITS, subject, 10, false).unwrap();
            let mut m = p.motions[&hash].clone();
            assert!(m.sign(&p, a(1), TECH, 11));
            if stage == 2 {
                assert!(m.sign(&p, a(2), WORLD, 12));
                assert!(m.sign(&p, a(3), WORLD, 12));
            }
            p.motions.insert(hash, m);
            if stage == 3 {
                for token in [4, 5] {
                    let wallet = a(token as u8);
                    p.enrollment.insert(token, (wallet, 1, 1, 250));
                    assert!(p.cast(3, 0, hash, token, wallet, 1, 12));
                }
            }
            let council = Council {
                binding: Binding::test_binding(manifest::WORLD),
                polity: cell::RefCell::new(p),
                now: cell::Cell::new(17),
            };
            use sails_rs::gstd::services::Service;
            let mut service = Governance(&council).expose(2);
            assert!(!service.execute(hash));
            council.now.set(18);
            assert!(service.execute(hash));
            assert!(!service.execute(hash));
            let state = council.polity.borrow();
            assert_eq!(state.motions[&hash].done, 18);
            assert_eq!(
                (state.last, state.manifest, state.delivery),
                ([0; 32], [0; 32], 0)
            );
            let target = council.binding.manifest.peers[manifest::WORLD];
            OUTBOX.with(|log| {
                assert_eq!(
                    log.take(),
                    vec![(target, UPDATE_LIMITS, (hash, 3u32, 80u32, values).encode())]
                )
            });
        }
    }
}
