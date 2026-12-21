use super::*;
use ResultOfOrder::*;
use Role::{Technical, World};
const ANIMAL: Kind = (10, 1);
const TOOL: Kind = (11, 1);
const MILK: Kind = (RESOURCE, 2);

fn actor(n: u8) -> ActorId {
    ActorId::new([n; 32])
}
fn fresh() -> Ledger {
    Ledger::new(
        Scope {
            network: [42; 32],
            origin: actor(9),
            partition: 5,
            authorities: [actor(1), actor(2)],
            versions: [1, 1],
        },
        [actor(3), actor(4)],
    )
}
fn append(kind: Kind, mode: Mode, cap: u64) -> Change {
    Change::Append(
        kind,
        Definition {
            mode,
            cap,
            manifest: [5; 32],
            unit: 1,
        },
    )
}
fn grant(id: u64, issuer: u8, recipe: Recipe, cap: u64) -> Change {
    Change::Grant(
        id,
        Permit {
            issuer: actor(issuer),
            code: [6; 32],
            interface: [7; 32],
            configuration: [8; 32],
            generation: 1,
            schema: 1,
            recipe,
            cap,
        },
    )
}
fn proposal(id: u64, change: Change) -> Proposal {
    Proposal {
        id,
        from: 1,
        until: 1000,
        change,
    }
}
fn apply(l: &mut Ledger, change: Change) -> Proposal {
    let p = proposal(l.decisions.len() as u64 + 1, change);
    assert!(l.approve(actor(1), Technical, p, 1));
    assert!(l.approve(actor(2), World, p, 2));
    assert_eq!(l.decisions[&p.id].applied, 2);
    p
}
fn req(nonce: u64, grant: u64) -> Request {
    Request {
        key: (RESIDENT, nonce),
        control: 1,
        grant,
        source: None,
    }
}
fn workshop() -> Ledger {
    let mut l = fresh();
    apply(&mut l, append(TOOL, Mode::Manufactured, 3));
    apply(&mut l, grant(1, 5, Recipe::Make(1, 3, TOOL, 2), 2));
    apply(&mut l, grant(2, 5, Recipe::Make(0, 4, TOOL, 1), 2));
    l
}
fn animals() -> Ledger {
    let mut l = fresh();
    apply(&mut l, append(ANIMAL, Mode::Wild, 1));
    apply(&mut l, grant(1, 5, Recipe::Capture(ANIMAL), 2));
    apply(&mut l, grant(2, 6, Recipe::Capture(ANIMAL), 2));
    l
}

#[test]
fn requires_actual_sources_in_either_order() {
    for reverse in [true, false] {
        let mut l = fresh();
        let p = proposal(1, append(MILK, Mode::Output, 10));
        assert!(!l.approve(actor(3), World, p, 1));
        assert!(!l.approve(actor(2), Technical, p, 1));
        assert!(l.decisions.is_empty());
        let mut roles = [(actor(1), Technical), (actor(2), World)];
        if reverse {
            roles.reverse();
        }
        let [(a, x), (b, y)] = roles;
        for now in 1..=2 {
            assert!(l.approve(a, x, p, now));
        }
        assert!(!l.catalog.contains_key(&MILK));
        assert_eq!(l.decisions[&1].applied, 0);
        assert!(!l.approve(b, y, proposal(1, append(MILK, Mode::Output, 11)), 3));
        assert!(!l.approve(b, y, p, p.until));
        assert!(l.approve(b, y, p, 4));
        assert!(l.approve(b, y, p, 5));
        assert_eq!(l.decisions[&1].applied, 4);
        assert_eq!(l.catalog[&MILK].definition.cap, 10);
    }
}
#[test]
fn cannot_splice_world_scope_epoch_code_and_recipe() {
    let mut l = animals();
    let p = proposal(4, grant(3, 6, Recipe::Capture(ANIMAL), 1));
    assert!(l.approve(actor(1), Technical, p, 3));
    let original = l.scope;
    for scope in [
        Scope {
            network: [43; 32],
            ..original
        },
        Scope {
            origin: actor(8),
            ..original
        },
        Scope {
            versions: [1, 2],
            ..original
        },
        Scope {
            partition: 6,
            ..original
        },
    ] {
        l.scope = scope;
        assert!(!l.approve(actor(2), World, p, 4));
    }
    l.scope = original;
    let Change::Grant(_, terms) = p.change else {
        unreachable!()
    };
    for other in [
        Permit {
            code: [2; 32],
            ..terms
        },
        Permit {
            issuer: actor(7),
            ..terms
        },
        Permit {
            generation: 2,
            ..terms
        },
        Permit { cap: 2, ..terms },
        Permit {
            configuration: [3; 32],
            ..terms
        },
        Permit {
            recipe: Recipe::Capture(TOOL),
            ..terms
        },
    ] {
        assert!(!l.approve(actor(2), World, proposal(4, Change::Grant(3, other)), 4));
    }
    assert!(!l.grants.contains_key(&3));
}
#[test]
#[should_panic]
fn one_authority_cannot_fill_both_roles() {
    let s = fresh().scope;
    Ledger::new(
        Scope {
            authorities: [actor(1); 2],
            ..s
        },
        [actor(3), actor(4)],
    );
}
#[test]
fn catalog_is_append_only_no_mining_or_core_category_backdoor() {
    let mut l = workshop();
    let before = l.catalog.clone();
    for c in [
        append((3, 0), Mode::Output, 1),
        append((3, 3), Mode::Output, 1),
        append(MILK, Mode::Natural, 1),
        append((1, 1), Mode::Wild, 1),
        append(TOOL, Mode::Manufactured, 10),
        grant(3, 6, Recipe::Produce(TOOL, 0, 1), 10),
        grant(3, 6, Recipe::Make(0, 1, TOOL, 2), 1),
        grant(1, 6, Recipe::Make(0, 1, TOOL, 1), 1),
        grant(3, 6, Recipe::Capture(TOOL), 1),
    ] {
        assert!(!l.approve(actor(1), Technical, proposal(4, c), 5));
    }
    assert_eq!(before, l.catalog);
}
#[test]
fn shared_cap_held_at_reserve_with_both_arrival_orders() {
    for first in [0, 1] {
        let mut l = animals();
        let a = req(1, 1);
        let b = Request {
            key: (ORGANIZATION, 1),
            ..req(1, 2)
        };
        let work = [(a, actor(3), actor(5)), (b, actor(4), actor(6))];
        let (early, owner, issuer) = work[first];
        let (late, other, second) = work[1 - first];
        l.reserve(owner, early, 5).unwrap();
        l.reserve(owner, early, 6).unwrap();
        assert_eq!(l.reserve(other, late, 6), None);
        assert!(!l.orders.contains_key(&late.key));
        assert_eq!(l.catalog[&ANIMAL].reserved, 1);
        assert_eq!(l.grants[&early.grant].reserved, 1);
        assert_eq!(l.grants[&late.grant].reserved, 0);
        assert_eq!(l.settle(second, early.key, 6), None);
        l.release(owner, early.key, 7).unwrap();
        l.reserve(other, late, 7).unwrap();
        l.release(owner, early.key, 8).unwrap();
        assert_eq!(l.catalog[&ANIMAL].reserved, 1);
        assert_eq!(l.grants[&early.grant].reserved, 0);
        assert_eq!(l.settle(issuer, early.key, 8), Some(Released));
        let result = Some(Issued((late.grant, 1)));
        assert_eq!(l.settle(second, late.key, 9), result);
        assert_eq!(l.settle(second, late.key, 10), result);
        assert_eq!(l.catalog[&ANIMAL].issued, 1);
        assert_eq!(l.catalog[&ANIMAL].reserved, 0);
        assert_eq!(l.grants[&late.grant].reserved, 0);
        assert_eq!(l.items.len(), 1);
        assert_eq!(l.items[&(late.grant, 1)].source, late.key);
        assert_eq!(
            l.reserve(
                owner,
                Request {
                    key: (early.key.0, 2),
                    ..early
                },
                11
            ),
            None
        );
    }
}
#[test]
fn grant_reservations_do_not_block_another_grant_with_spare_shared_capacity() {
    let mut l = fresh();
    apply(&mut l, append(ANIMAL, Mode::Wild, 2));
    for i in 1..=2 {
        apply(&mut l, grant(i, 5, Recipe::Capture(ANIMAL), 1));
    }
    let a = req(1, 1);
    let b = Request {
        key: (ORGANIZATION, 1),
        ..a
    };
    l.reserve(actor(3), a, 4).unwrap();
    assert_eq!(l.reserve(actor(4), b, 4), None);
    let c = Request { grant: 2, ..b };
    l.reserve(actor(4), c, 4).unwrap();
    assert_eq!(l.catalog[&ANIMAL].reserved, 2);
    l.settle(actor(5), c.key, 5).unwrap();
    assert_eq!(l.catalog[&ANIMAL].reserved, 1);
    assert_eq!(l.catalog[&ANIMAL].issued, 1);
    assert_eq!(l.grants[&1].reserved, 1);
    l.release(actor(3), a.key, 6).unwrap();
    assert_eq!(l.catalog[&ANIMAL].reserved, 0);
    assert_eq!(l.catalog[&ANIMAL].issued, 1);
    assert_eq!(l.grants[&1].issued, 0);
}

#[test]
fn revocation_preserves_other_recipes_and_returns_held_input_once() {
    let mut l = workshop();
    let r = req(1, 1);
    l.reserve(actor(3), r, 3).unwrap();
    l.reserve(actor(3), r, 4).unwrap();
    assert_eq!(l.reserve(actor(3), req(1, 2), 4), None);
    assert_eq!(l.balance(RESIDENT, 1).held, 3);
    assert_eq!(l.rotate(actor(3), RESIDENT, 1, actor(8)), None);
    let revoke = proposal(4, Change::Revoke(1));
    assert!(l.approve(actor(1), Technical, revoke, 4));
    assert!(l.approve(actor(2), World, revoke, 5));
    assert!(l.approve(actor(2), World, l.decisions[&2].proposal, 6));
    assert_eq!(l.settle(actor(5), r.key, 6), None);
    for _ in 0..2 {
        l.release(actor(7), r.key, 7).unwrap();
    }
    assert_eq!(
        l.balance(RESIDENT, 1),
        Balance {
            free: 10,
            ..Default::default()
        }
    );
    assert_eq!(l.grants[&1].reserved, 0);
    assert_eq!(l.catalog[&TOOL].reserved, 0);
    assert_eq!(l.reserve(actor(3), req(2, 1), 8), None);
    let s = req(2, 2);
    l.reserve(actor(3), s, 9).unwrap();
    assert_eq!(l.settle(actor(5), s.key, 10), Some(Issued((2, 1))));
    assert_eq!(l.release(actor(3), s.key, 11), None);
    assert_eq!(l.balance(RESIDENT, 0).free, 16);
}
#[test]
fn expiry_and_overflow_leave_exit_open() {
    let mut l = workshop();
    let r = req(1, 1);
    assert_eq!(l.reserve(actor(3), r, u32::MAX - TTL + 1), None);
    assert_eq!(l.balance(RESIDENT, 1).free, 10);
    l.reserve(actor(3), r, 10).unwrap();
    assert_eq!(l.release(actor(7), r.key, 10 + TTL - 1), None);
    assert_eq!(l.settle(actor(5), r.key, 10 + TTL), None);
    l.release(actor(7), r.key, 10 + TTL).unwrap();
    assert_eq!(l.grants[&1].reserved, 0);
    assert_eq!(l.catalog[&TOOL].reserved, 0);
    assert_eq!(l.balance(RESIDENT, 1).free, 10);
    assert_eq!(l.settle(actor(5), r.key, 11 + TTL), Some(Released));
    assert!(l.items.is_empty());
}

#[test]
fn period_follows_the_item_across_transfer_rotation_and_recipe_change() {
    let mut l = animals();
    let r = req(1, 1);
    l.reserve(actor(3), r, 5).unwrap();
    assert_eq!(l.settle(actor(5), r.key, 6), Some(Issued((1, 1))));
    let original = l.items[&(1, 1)];
    let old = l.balances.clone();
    let old_defs = l.catalog.clone();
    apply(&mut l, append(MILK, Mode::Output, 8));
    for (id, issuer) in [(3, 5), (4, 6)] {
        apply(&mut l, grant(id, issuer, Recipe::Produce(ANIMAL, 2, 4), 8));
    }
    assert_eq!(l.balances, old);
    for (k, d) in old_defs {
        assert_eq!(l.catalog[&k], d);
    }
    assert_eq!(original, l.items[&(1, 1)]);
    let y = Request {
        source: Some(((1, 1), 1)),
        ..req(2, 3)
    };
    let start = original.born + CYCLE;
    assert_eq!(l.reserve(actor(3), y, start - 1), None);
    l.reserve(actor(3), y, start).unwrap();
    assert_eq!(l.catalog[&(RESOURCE, 2)].reserved, 4);
    assert_eq!(
        l.transfer(actor(3), RESIDENT, 1, (1, 1), 1, ORGANIZATION),
        None
    );
    for _ in 0..2 {
        assert_eq!(l.settle(actor(5), y.key, start + 1), Some(Produced(2, 4)));
    }
    l.transfer(actor(3), RESIDENT, 1, (1, 1), 1, ORGANIZATION)
        .unwrap();
    l.rotate(actor(4), ORGANIZATION, 1, actor(8)).unwrap();
    let z = Request {
        key: (ORGANIZATION, 1),
        control: 2,
        grant: 4,
        source: Some(((1, 1), 2)),
    };
    assert_eq!(l.reserve(actor(8), z, start + 2), None);
    let next = start + CYCLE;
    assert_eq!(l.reserve(actor(4), z, next), None);
    assert_eq!(l.reserve(actor(8), Request { control: 1, ..z }, next), None);
    l.reserve(actor(8), z, next).unwrap();
    assert_eq!(l.settle(actor(6), z.key, next + 1), Some(Produced(2, 4)));
    assert_eq!(l.balance(RESIDENT, 2).free, 4);
    assert_eq!(l.balance(ORGANIZATION, 2).free, 4);
    assert_eq!(l.catalog[&MILK].issued, 8);
    assert_eq!(
        l.reserve(
            actor(8),
            Request {
                key: (ORGANIZATION, 2),
                ..z
            },
            next + CYCLE
        ),
        None
    );
    // Death never reopens the original capture pool.
    l.retire(actor(8), ORGANIZATION, 2, (1, 1), 2, next + 2 * CYCLE)
        .unwrap();
    assert_eq!(l.reserve(actor(3), req(3, 2), next + 2 * CYCLE), None);
}
#[test]
fn same_number_subjects_and_wallet_versions_never_alias() {
    let mut l = workshop();
    assert_eq!(l.reserve(actor(4), req(1, 1), 5), None);
    l.rotate(actor(3), RESIDENT, 1, actor(7)).unwrap();
    l.rotate(actor(7), RESIDENT, 2, actor(3)).unwrap();
    assert_eq!(l.reserve(actor(3), req(1, 1), 5), None);
    let r = Request {
        control: 3,
        ..req(1, 1)
    };
    l.reserve(actor(3), r, 5).unwrap();
    let id = (1, 1);
    assert_eq!(l.settle(actor(5), r.key, 6), Some(Issued(id)));
    assert_eq!(l.transfer(actor(3), ORGANIZATION, 3, id, 1, RESIDENT), None);
    assert_eq!(l.transfer(actor(4), RESIDENT, 3, id, 1, ORGANIZATION), None);
    l.transfer(actor(3), RESIDENT, 3, id, 1, ORGANIZATION)
        .unwrap();
    l.transfer(actor(4), ORGANIZATION, 1, id, 2, RESIDENT)
        .unwrap();
    assert_eq!(l.transfer(actor(3), RESIDENT, 3, id, 1, ORGANIZATION), None);
    assert_eq!(l.items[&id].revision, 3);
    assert_eq!(l.items[&id].source, r.key);
    assert_eq!(l.balance(ORGANIZATION, 1).free, 0);
}
#[test]
fn recovery_is_once_only_and_never_replenishes_natural_budget() {
    let mut l = workshop();
    let ore = l.catalog[&(3, 1)];
    let id = (1, 1);
    l.reserve(actor(3), req(1, 1), 4).unwrap();
    l.settle(actor(5), (RESIDENT, 1), 5).unwrap();
    l.transfer(actor(3), RESIDENT, 1, id, 1, ORGANIZATION)
        .unwrap();
    apply(&mut l, Change::Revoke(1));
    assert_eq!(l.retire(actor(3), RESIDENT, 1, id, 1, 6), None);
    l.retire(actor(4), ORGANIZATION, 1, id, 2, 6).unwrap();
    assert_eq!(l.retire(actor(4), ORGANIZATION, 1, id, 3, 7), None);
    assert_eq!(l.transfer(actor(4), ORGANIZATION, 1, id, 3, RESIDENT), None);
    assert_eq!(l.settle(actor(5), (RESIDENT, 1), 8), Some(Issued(id)));
    assert_eq!(l.balance(RESIDENT, 1).consumed, 3);
    assert_eq!(l.balance(ORGANIZATION, 1).recovered, 2);
    assert_eq!(l.balance(ORGANIZATION, 1).free, 2);
    assert_eq!(l.balance(RESIDENT, 1).free, 7);
    assert_eq!(l.catalog[&(3, 1)], ore);
    assert_eq!(l.catalog[&TOOL].issued, 1);
    assert_eq!(l.items[&id].retired, 6);
}
#[test]
fn grant_budget_survives_new_issuer_and_retries() {
    let mut l = workshop();
    for n in 1..=2 {
        l.reserve(actor(3), req(n, 1), 5).unwrap();
        l.settle(actor(5), (RESIDENT, n), 6).unwrap();
    }
    assert_eq!(l.reserve(actor(3), req(3, 1), 7), None);
    apply(&mut l, grant(3, 6, Recipe::Make(0, 1, TOOL, 0), 9));
    l.reserve(actor(3), req(3, 3), 8).unwrap();
    assert_eq!(l.settle(actor(6), (RESIDENT, 3), 9), Some(Issued((3, 1))));
    assert_eq!(l.reserve(actor(3), req(4, 2), 10), None);
    assert_eq!(l.catalog[&TOOL].issued, 3);
    assert_eq!(l.grants[&1].issued, 2);
}
