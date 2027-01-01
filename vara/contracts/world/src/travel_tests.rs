use crate::*;
use mobility::{BASE, FARE_VERSION, FOOT};
use rules::{FEE, WINDOW};
const A: ActorId = ActorId::new([1; 32]);
const B: ActorId = ActorId::new([2; 32]);
const GOV: ActorId = ActorId::new([3; 32]);
const WORLD: ([u8; 32], ActorId) = ([8; 32], ActorId::new([9; 32]));
const QUOTE: mobility::Quote = (1, 1, FARE_VERSION, FOOT, 100);
fn spawn(m: &mut Geography, tile: CoordinateKey) {
    let token = m.travel.residents.len() as u64 + 1;
    m.travel.birth(token, tile, 1);
    m.travel.residents.get_mut(&token).unwrap().appearance = ("旅人".into(), 1, 0);
}
fn snapshot(m: &Geography) -> Vec<u8> {
    (
        &m.travel,
        &m.funds,
        &m.receipts,
        &m.pending,
        &m.registrations,
    )
        .encode()
}
fn base() -> (Geography, CoordinateKey) {
    let mut m = Geography::create([7; 32]);
    let c = m.centers[0];
    spawn(&mut m, c);
    assert_eq!(m.travel.position(1), Some((c, 0, 1, None)));
    (m, c)
}
fn finish(m: &mut Geography, key: Key, at: u32) {
    let version = m.receipts[&key].6;
    let burns = m
        .rules
        .get(version)
        .unwrap_or_else(|| m.rules.at(at))
        .burns();
    m.funds.finish(
        key,
        &m.receipts[&key],
        GOV,
        burns,
        MessageId::new([9; 32]),
        at,
    );
    assert!(m.funds.balanced());
}
fn east(
    m: &mut Geography,
    c: CoordinateKey,
    targets: Option<(u32, Vec<CoordinateKey>)>,
) -> Option<u8> {
    let value =
        m.entry_cost(c + 1).unwrap() + targets.as_ref().map_or(0, |r| r.1.len() as u128 * FEE);
    m.travel_request(
        (A, 2),
        1,
        (c, 0),
        Some((1, vec![1])),
        targets,
        QUOTE,
        value,
        2,
        2,
        MessageId::zero(),
        GOV,
    )
}
#[test]
fn paths_preserve_order_multiplicity_and_unknown_cells() {
    let (mut m, c) = base();
    let price = |p| m.entry_cost(p).unwrap();
    let lap = price(c + 1) + price(c);
    assert_eq!(
        m.validate_route(c, &(256, vec![0x11; 64])),
        Some((c, 128 * lap))
    );
    assert_eq!(
        m.validate_route(c, &(4, vec![0b10_00_11_01])),
        Some((
            c,
            price(c + 1) + price(c + (1 << 20) + 1) + price(c + (1 << 20)) + price(c)
        ))
    );
    for bad in [
        (0, vec![]),
        (257, vec![0; 65]),
        (1, vec![4]),
        (2, vec![5]),
        (4, vec![]),
        (1, vec![0, 0]),
    ] {
        assert_eq!(m.validate_route(c, &bad), None)
    }
    assert_eq!(m.validate_route(c + 2, &(1, vec![0])), None);
    assert_eq!(m.validate_route(u64::MAX, &(1, vec![0])), None);
    assert_eq!(m.validate_route(c, &(2, vec![1])), Some((c, lap)));
    let p = m.plots[&c].clone();
    for n in [id(127, -128), id(-128, -127), id(524287, 0), id(-524288, 0)] {
        m.plots.insert(n, p.clone());
    }
    assert_eq!(m.validate_route(id(127, -128), &(1, vec![1])), None);
    assert_eq!(m.validate_route(id(524287, 0), &(1, vec![1])), None);
    assert_eq!(m.validate_route(id(-524288, 0), &(1, vec![0])), None);
    assert!(lap >= 2 * BASE);
}

#[test]
fn stale_origin_rules_and_fare_never_write() {
    let (mut m, c) = base();
    let fare = m.entry_cost(c + 1).unwrap();
    let before = snapshot(&m);
    for (who, n, origin, price, q) in [
        (A, 0, (c, 0), fare, QUOTE),
        (A, 2, (c, 1), fare, QUOTE),
        (A, 2, (m.centers[1], 0), fare, QUOTE),
        (A, 2, (c, 0), fare - 1, QUOTE),
        (A, 2, (c, 0), fare + 1, QUOTE),
        (A, 2, (c, 0), fare, (1, 2, 1, 1, 100)),
        (A, 2, (c, 0), fare, (1, 1, 2, 1, 100)),
        (A, 2, (c, 0), fare, (1, 1, 1, 2, 100)),
        (A, 2, (c, 0), fare, (1, 1, 1, 1, 2)),
    ] {
        assert_eq!(
            m.travel_request(
                (who, n),
                1,
                origin,
                Some((1, vec![1])),
                None,
                q,
                price,
                2,
                2,
                MessageId::zero(),
                GOV
            ),
            None
        );
        assert_eq!(snapshot(&m), before);
    }
    assert!(east(&mut m, c, Some((1, vec![]))).is_none());
    assert!(east(&mut m, c, Some((1, vec![c + 2; MAX_SURVEY + 1]))).is_none());
    assert_eq!(before, snapshot(&m));
}

#[test]
fn invalid_exploration_retains_fare_and_exact_refund() {
    for targets in [
        vec![0],
        vec![0, 1],
        vec![2, 2],
        vec![2, 4],
        vec![2, 3, (1 << 20) + 4],
        vec![(1 << 20) + 1],
        vec![2 << 20],
    ] {
        let (mut m, c) = base();
        let fare = m.entry_cost(c + 1).unwrap();
        let ids: Vec<_> = targets.iter().map(|n| c + n).collect();
        assert_eq!(east(&mut m, c, Some((1, ids.clone()))), Some(3));
        assert_eq!(m.travel.position(1), Some((c + 1, 1, 2, Some((A, 2)))));
        assert_eq!(m.funds.pending, targets.len() as u128 * FEE);
        assert!(m.pending.is_empty());
        assert_eq!(m.deadline, 0);
        finish(&mut m, (A, 2), 2);
        let order = &m.funds.orders[&(A, 2)];
        assert_eq!(order.terms.4, ids);
        assert_eq!(order.payments.len(), 1);
        assert_eq!(order.payments[0].recipient, A);
        assert_eq!(order.payments[0].value, targets.len() as u128 * FEE);
        assert_eq!(
            (m.funds.pending, m.funds.burn_locked, m.travel.fares),
            (0, fare, fare)
        );
    }
}
#[test]
fn stale_round_or_exploration_pause_allows_journey_but_mobility_pause_does_not() {
    for module in [0, 1, 6] {
        let (mut m, c) = base();
        m.lifecycle.emergency = GOV;
        if module != 0 {
            assert!(m.lifecycle.pause(GOV, 1, module, 10, "stop".into()));
        }
        let before = snapshot(&m);
        let result = east(
            &mut m,
            c,
            Some((if module == 0 { 2 } else { 1 }, vec![c + 2])),
        );
        if module == 6 {
            assert!(result.is_none());
            assert_eq!(snapshot(&m), before)
        } else {
            assert_eq!(result, Some(3));
            assert_eq!(m.receipts[&(A, 2)].5, FEE)
        }
    }
}

#[test]
fn timeout_preserves_later_position_and_does_not_refund_the_fare() {
    let (mut m, c) = base();
    let fare = m.entry_cost(c + 1).unwrap();
    assert_eq!(east(&mut m, c, Some((1, vec![c + 2]))), Some(1));
    assert_eq!(m.registrations.get(&1), Some(&(A, 2)));
    let back = m.entry_cost(c).unwrap();
    assert_eq!(
        m.travel_request(
            (A, 3),
            1,
            (c + 1, 1),
            Some((1, vec![0])),
            None,
            QUOTE,
            back,
            3,
            3,
            MessageId::zero(),
            GOV
        ),
        Some(2)
    );
    finish(&mut m, (A, 3), 3);
    let deadline = m.expiry();
    assert_eq!(m.expire_round(1, deadline - 1), None);
    assert_eq!(m.expire_round(2, deadline), None);
    assert_eq!(m.expire_round(1, deadline), Some(vec![(A, 2)]));
    assert_eq!(m.expire_round(1, deadline), None);
    finish(&mut m, (A, 2), deadline);
    assert_eq!(m.travel.position(1), Some((c, 2, 3, Some((A, 3)))));
    assert_eq!(m.funds.due, FEE);
    assert_eq!(m.funds.burn_locked, fare + back);
    assert_eq!(m.receipts[&(A, 2)].1, 3);
    assert_eq!(m.receipts[&(A, 2)].4, fare);
    assert!(m.pending.is_empty() && m.registrations.is_empty());
    assert_eq!(east(&mut m, c, None), None);
    assert_eq!(
        m.travel_request(
            (A, 4),
            1,
            (c, 0),
            Some((1, vec![1])),
            None,
            QUOTE,
            fare,
            20,
            20,
            MessageId::zero(),
            GOV
        ),
        None
    );
}

#[test]
fn discovery_competes_by_target_across_different_departures_and_orders() {
    let (mut m, c) = base();
    spawn(&mut m, c + (1 << 20) + 1);
    let other = c + (1 << 20) + 2;
    let shared = c + 2;
    let new = m.reveal(c + (1 << 20) + 2, 1, [1; 32], 1);
    m.plots.insert(other, new);
    assert_eq!(east(&mut m, c, Some((1, vec![shared]))), Some(1));
    let next = other + 1;
    let fare = m.entry_cost(other).unwrap();
    assert_eq!(
        m.travel_request(
            (B, 2),
            2,
            (c + (1 << 20) + 1, 0),
            Some((1, vec![1])),
            Some((1, vec![next, shared])),
            QUOTE,
            fare + 2 * FEE,
            3,
            3,
            MessageId::zero(),
            GOV
        ),
        Some(1)
    );
    let revenue = m.settle([9; 32], 10, 10);
    assert_eq!(revenue, 2 * FEE);
    finish(&mut m, (A, 2), 10);
    finish(&mut m, (B, 2), 10);
    assert_eq!(m.funds.orders[&(B, 2)].terms.4, vec![next, shared]);
    assert_eq!(m.receipts[&(A, 2)].3.len() + m.receipts[&(B, 2)].3.len(), 2);
    assert_eq!(m.plots[&next].discoverer, 2);
    assert_eq!(m.funds.burn_locked, m.travel.fares + 2 * FEE);
    assert_eq!(m.funds.due, FEE);
    assert_eq!(m.funds.pending, 0);
    assert_eq!(m.travel.position(1).unwrap().0, c + 1);
    assert_eq!(m.travel.position(2).unwrap().0, other);
}

#[test]
fn price_activation_cannot_reprice_an_arrival_or_admit_an_old_quote() {
    let (mut m, c) = base();
    m.lifecycle.governance = GOV;
    let effective = 2 + lifecycle::NOTICE;
    let r = m.rules.at(1);
    assert!(m.schedule_rules(
        WORLD,
        GOV,
        2,
        [12; 32],
        1,
        effective,
        (FEE * 2, r.buy, r.birth, r.transfer, r.travel),
        r.burns(),
        r.windows()
    ));
    let fare = m.entry_cost(c + 1).unwrap();
    assert_eq!(
        m.travel_request(
            (A, 2),
            1,
            (c, 0),
            Some((1, vec![1])),
            Some((1, vec![c + 2])),
            QUOTE,
            fare + FEE,
            effective - WINDOW,
            effective - WINDOW,
            MessageId::zero(),
            GOV
        ),
        Some(1)
    );
    assert_eq!(m.deadline, effective);
    let paid = m.settle([8; 32], effective, effective);
    finish(&mut m, (A, 2), effective);
    assert_eq!(paid, FEE);
    assert_eq!(m.funds.burn_locked, fare + FEE);
    let back = m.entry_cost(c).unwrap();
    assert_eq!(
        m.travel_request(
            (A, 3),
            1,
            (c + 1, 1),
            Some((1, vec![0])),
            None,
            QUOTE,
            back,
            effective,
            effective,
            MessageId::zero(),
            GOV
        ),
        None
    );
    assert_eq!(m.travel.position(1).unwrap().1, 1);
    assert_eq!(
        m.travel_request(
            (A, 3),
            1,
            (c + 1, 1),
            Some((1, vec![0])),
            None,
            (1, 2, 1, 1, 100),
            back,
            effective,
            effective,
            MessageId::zero(),
            GOV
        ),
        Some(2)
    );
    finish(&mut m, (A, 3), effective);
}

#[test]
fn eight_distinct_frontiers_reveal_three_new_neighbors_each() {
    let mut m = Geography::create([7; 32]);
    let mut keys = Vec::new();
    for i in 0..8 {
        let center = m.centers[i];
        let actor = ActorId::new([10 + i as u8; 32]);
        let key = (actor, 2);
        spawn(&mut m, center + 1);
        let at = center + 2;
        let edge = m.reveal(at, 0, [7; 32], 1);
        m.plots.insert(at, edge);
        let targets = vec![at + 1, at - (1 << 20), at + (1 << 20)];
        let fare = m.entry_cost(at).unwrap();
        assert_eq!(
            m.travel_request(
                key,
                i as u64 + 1,
                (center + 1, 0),
                Some((1, vec![1])),
                Some((1, targets)),
                QUOTE,
                fare + 3 * FEE,
                2,
                2,
                MessageId::zero(),
                GOV
            ),
            Some(1)
        );
        keys.push(key);
    }
    assert_eq!(m.funds.pending, 24 * FEE);
    let before = m.plots.len();
    let paid = m.settle([9; 32], 10, 10);
    assert_eq!(paid, 24 * FEE);
    assert_eq!(m.plots.len(), before + 24);
    for key in keys {
        finish(&mut m, key, 10);
    }
    assert_eq!(m.funds.pending, 0);
    assert_eq!(m.funds.due, 0);
    assert_eq!(m.funds.burn_locked, m.travel.fares + paid);
}

#[test]
fn journal_pages_keep_historical_keys_and_deny_replayed_nonce() {
    let (mut m, c) = base();
    let path = (2, vec![1]);
    let (_, fare) = m.validate_route(c, &path).unwrap();
    for seq in 1..=130 {
        let key = (A, u128::from(seq) + 1);
        let submit = |m: &mut Geography, revision| {
            m.travel_request(
                key,
                1,
                (c, revision),
                Some(path.clone()),
                None,
                QUOTE,
                fare,
                2,
                2,
                MessageId::zero(),
                GOV,
            )
        };
        assert_eq!(submit(&mut m, seq - 1), Some(2));
        finish(&mut m, key, 2);
        assert_eq!(submit(&mut m, seq), None);
        assert_eq!(m.travel.position(1), Some((c, seq, 2, Some(key))));
    }
    assert_eq!(m.funds.burn_locked, 130 * fare);
}

#[test]
fn travel_across_genesis_seam_uses_encoded_coordinates_and_known_land_only() {
    let (mut m, c) = base();
    let p = m.plots[&c].clone();
    for x in -128..=128 {
        m.plots.insert(id(x, -128), p.clone());
    }
    let start = id(-128, -128);
    let expected = (-127..=128)
        .map(|x| m.entry_cost(id(x, -128)).unwrap())
        .sum();
    assert_eq!(
        m.validate_route(start, &(256, vec![0x55; 64])),
        Some((id(128, -128), expected))
    );
    assert_eq!(
        m.validate_route(id(128, -128), &(1, vec![0])),
        Some((id(127, -128), m.entry_cost(id(127, -128)).unwrap()))
    );
    m.plots.remove(&id(0, -128));
    assert_eq!(m.validate_route(start, &(256, vec![0x55; 64])), None);
}

#[test]
fn connected_surveys_preserve_click_order_and_do_not_teleport() {
    for offsets in [
        vec![5, 4, 3, 2, (1 << 20) + 2],
        vec![11, 10, 9, 8, 7, 6, 5, 4, 3, 2],
    ] {
        let (mut m, c) = base();
        let ids: Vec<_> = offsets.iter().map(|i| c + i).collect();
        assert_eq!(east(&mut m, c, Some((1, ids.clone()))), Some(1));
        assert_eq!(m.pending[&1], ids);
        assert_eq!(m.funds.orders[&(A, 2)].terms.4, ids);
        let paid = m.settle([4; 32], 10, 10);
        assert_eq!(paid, FEE * ids.len() as u128);
        assert_eq!(m.receipts[&(A, 2)].5, 0);
        assert_eq!(m.receipts[&(A, 2)].3, ids);
        assert_eq!(m.travel.position(1).unwrap().0, c + 1);
        finish(&mut m, (A, 2), 10);
    }
}

#[test]
fn tail_never_strands_a_distant_discovery_or_charges_for_skipped_cells() {
    for slots in 1..10u64 {
        let (mut m, c) = base();
        m.grid.revealed = CAP - slots;
        let ids: Vec<_> = (2..12).rev().map(|i| c + i).collect();
        assert_eq!(east(&mut m, c, Some((1, ids))), Some(1));
        let paid = m.settle([slots as u8; 32], 10, 10);
        assert_eq!(m.grid.revealed, CAP);
        assert_eq!(paid, FEE * slots as u128);
        assert_eq!(m.receipts[&(A, 2)].5, FEE * (10 - slots as u128));
        for i in 0..10 {
            assert_eq!(m.plots.contains_key(&(c + 2 + i)), i < slots);
        }
        finish(&mut m, (A, 2), 10);
    }
}

#[test]
fn aggregate_limit_is_atomic_even_with_competing_requests() {
    let (mut m, c) = base();
    let ids: Vec<_> = (2..22).map(|i| c + i).collect();
    for n in 2..=4 {
        m.pending.insert(n, ids.clone());
    }
    assert_eq!(east(&mut m, c, Some((1, ids))), Some(3));
    assert!(!m.pending.contains_key(&1));
    assert_eq!(m.receipts[&(A, 2)].5, FEE * 20);
}

// Two approaches across the boundary between Regions 0 and -1. A
// synthetic frontier lets this test exercise the global tail without
// allocating the rest of the continent.
#[test]
fn overlapping_surveys_across_a_region_share_one_checkpoint_and_one_draw() {
    for slots in 1..=3 {
        let mut m = Geography::create([8; 32]);
        let c = m.centers[0];
        m.grid.revealed = CAP - slots;
        let targets = vec![id(-1, 150), id(0, 150), id(1, 150)];
        let before = m.generated;
        for (token, wallet, x) in [(1, A, -2), (2, B, 2)] {
            let from = id(x, 150);
            m.copy_anchor(c, from);
            spawn(&mut m, from);
            assert_eq!(
                m.travel_request(
                    (wallet, 2),
                    token,
                    (from, 0),
                    None,
                    Some((1, targets.clone())),
                    QUOTE,
                    3 * FEE,
                    2,
                    2,
                    MessageId::zero(),
                    GOV
                ),
                Some(1)
            );
        }
        let paid = m.settle([5; 32], 8, 10);
        assert_eq!(paid, slots as u128 * FEE);
        assert_eq!(
            paid + m.receipts[&(A, 2)].5 + m.receipts[&(B, 2)].5,
            6 * FEE
        );
        assert_eq!(m.grid.revealed, CAP);
        let won: Vec<_> = targets.iter().filter_map(|t| m.plots.get(t)).collect();
        assert_eq!(won.len(), slots as usize);
        assert_eq!(
            m.generated[0] - before[0],
            won.iter().map(|p| p.initial[0] as u64).sum::<u64>()
        );
        assert_eq!(
            m.generated[1] - before[1],
            won.iter().map(|p| p.initial[1] as u64).sum::<u64>()
        );
        assert_eq!(
            m.receipts[&(A, 2)].3.len() + m.receipts[&(B, 2)].3.len(),
            slots as usize
        );
        assert_eq!(m.draw(1), Some(([5; 32], 8)));
        for wallet in [A, B] {
            finish(&mut m, (wallet, 2), 10)
        }
        assert_eq!(m.funds.pending, 0);
        assert!(m.expire_round(1, 18).is_none());
    }
}

// Synthetic last nine cells spanning two Regions. Keep resident IDs fixed
// when permuting arrivals, and keep each original signed target list intact.
fn tail_round(slots: u64, permutation: u8, seed: Option<[u8; 32]>) -> Vec<u8> {
    let mut m = Geography::create([8; 32]);
    let targets: Vec<_> = (-4..=4).map(|x| id(x, 150)).collect();
    let mut people = [(1, A, id(-5, 150)), (2, B, id(5, 150))];
    for (_, _, at) in people {
        m.copy_anchor(m.centers[0], at);
        spawn(&mut m, at);
    }
    m.grid.revealed = CAP - slots;
    let stock = m.generated;
    if permutation & 1 != 0 {
        people.reverse();
    }
    for (token, wallet, at) in people {
        let mut ids = targets.clone();
        if permutation & 2 != 0 {
            ids.reverse();
        }
        assert_eq!(
            m.travel_request(
                (wallet, 2),
                token,
                (at, 0),
                None,
                Some((1, ids.clone())),
                QUOTE,
                9 * FEE,
                2,
                2,
                MessageId::zero(),
                GOV,
            ),
            Some(1)
        );
        assert_eq!(m.funds.orders[&(wallet, 2)].terms.4, ids);
    }
    let deadline = m.deadline;
    let timeout = m.expiry();
    let at = if let Some(draw) = seed {
        let charged = m.settle(draw, 8, deadline);
        assert_eq!(charged, u128::from(slots) * FEE);
        assert_eq!(m.draw(1), Some((draw, 8)));
        deadline
    } else {
        assert_eq!(m.expire_round(1, timeout - 1), None);
        assert_eq!(m.expire_round(1, timeout), Some(vec![(A, 2), (B, 2)]));
        assert_eq!(m.draw(1), None);
        timeout
    };
    assert_eq!(m.expire_round(1, timeout), None);
    let revealed = if seed.is_some() { slots } else { 0 };
    assert_eq!(m.grid.revealed, CAP - slots + revealed);
    let plots: Vec<_> = targets.iter().map(|id| m.plots.get(id)).collect();
    assert_eq!(plots.iter().flatten().count() as u64, revealed);
    // With known land only at the two ends, there can be at most one gap.
    let mut gaps = plots.split(|p| p.is_some()).filter(|gap| !gap.is_empty());
    assert!(gaps.nth(1).is_none());
    assert_eq!(
        m.generated[0] - stock[0],
        plots
            .iter()
            .flatten()
            .map(|p| u64::from(p.initial[0]))
            .sum::<u64>()
    );
    assert_eq!(
        m.generated[1] - stock[1],
        plots
            .iter()
            .flatten()
            .map(|p| u64::from(p.initial[1]))
            .sum::<u64>()
    );
    let result = plots.encode();
    for (token, wallet, _) in people {
        let key = (wallet, 2);
        let expected = targets
            .iter()
            .filter(|id| m.plots.get(id).is_some_and(|p| p.discoverer == token))
            .count() as u128
            * FEE;
        finish(&mut m, key, at);
        let order = &m.funds.orders[&key];
        assert_eq!(order.burn_locked, expected);
        assert_eq!(order.payments.len(), usize::from(expected < order.attached));
        for refund in &order.payments {
            assert_eq!(refund.purpose, funds::REFUND);
            assert_eq!(refund.recipient, wallet);
            assert_eq!(refund.value, order.attached - expected);
        }
    }
    assert_eq!(m.funds.pending, 0);
    assert_eq!(m.funds.burn_locked, u128::from(revealed) * FEE);
    assert_eq!(m.funds.due + m.funds.burn_locked, 18 * FEE);
    (result, m.atlas, m.generated).encode()
}

#[test]
fn tail_draw_replays_across_regions_independent_of_arrival_and_click_order() {
    for slots in 1..=9 {
        for seed in 1..=8 {
            let draw = Some([seed; 32]);
            let reference = tail_round(slots, 0, draw);
            for permutation in 1..=3 {
                assert_eq!(tail_round(slots, permutation, draw), reference);
            }
        }
    }
}

#[test]
fn timed_out_tail_refunds_both_original_payers_without_revealing() {
    assert_eq!(tail_round(1, 0, None), tail_round(1, 3, None));
}

#[test]
fn governable_travel_fee_and_zero_burn_split_route_all_to_treasury() {
    let (mut m, c) = base();
    m.lifecycle.governance = GOV;
    let effective = 2 + m.lifecycle.notice_blocks;
    let r = m.rules.at(1);
    let new_travel = r.travel * 3;
    assert!(m.schedule_rules(
        WORLD,
        GOV,
        2,
        [77; 32],
        1,
        effective,
        (FEE * 2, r.buy, r.birth, r.transfer, new_travel),
        (0, 0, 0, 0, 0),
        r.windows(),
    ));
    let expected_fare = m.entry_cost_with(c + 1, new_travel).unwrap();
    assert_eq!(expected_fare, m.entry_cost(c + 1).unwrap() * 3);
    assert_eq!(
        m.travel_request(
            (A, 10),
            1,
            (c, 0),
            Some((1, vec![1])),
            None,
            (1, 2, FARE_VERSION, FOOT, 100),
            expected_fare,
            effective,
            effective,
            MessageId::zero(),
            GOV,
        ),
        Some(2)
    );
    finish(&mut m, (A, 10), effective);
    assert_eq!(m.funds.burn_locked, 0);
    assert_eq!(m.funds.due, expected_fare);
    assert_eq!(m.funds.orders[&(A, 10)].payments[0].purpose, funds::PROJECT);
    assert_eq!(m.funds.orders[&(A, 10)].payments[0].value, expected_fare);
}

#[test]
fn full_round_has_eight_distinct_residents_and_sixty_four_claims() {
    let mut m = Geography::create([7; 32]);
    let before = m.plots.len();
    for i in 0..9 {
        let pos = m.centers[i] + 1;
        let actor = ActorId::new([10 + i as u8; 32]);
        spawn(&mut m, pos);
        let ids = (1..=8).map(|n| pos + n).collect();
        let status = m.travel_request(
            (actor, 2),
            i as u64 + 1,
            (pos, 0),
            None,
            Some((1, ids)),
            QUOTE,
            8 * FEE,
            2,
            2,
            MessageId::zero(),
            GOV,
        );
        assert_eq!(status, Some(if i < 8 { 1 } else { 0 }));
    }
    assert_eq!(m.pending.len(), 8);
    let until = 10 + m.round_rules().priority;
    assert!(m.plots.values().all(|p| p.until == 0));
    assert_eq!(m.settle([9; 32], 10, 10), 64 * FEE);
    assert_eq!(m.plots.len(), before + 64);
    assert_eq!(m.plots.values().filter(|p| p.until == until).count(), 64);
    for plot in m.plots.values() {
        assert_eq!(plot.until, if plot.discoverer == 0 { 0 } else { until });
    }
    for n in 10..=18 {
        let key = (ActorId::new([n; 32]), 2);
        assert_eq!(m.receipts[&key].5, if n == 18 { 8 * FEE } else { 0 });
        finish(&mut m, key, 10);
    }
    assert_eq!(m.funds.pending, 0);
}

#[test]
fn last_four_slots_accept_four_but_not_five() {
    for n in [4u64, 5] {
        let (mut m, c) = base();
        for token in 2..=4 {
            m.pending.insert(token, (2..22).map(|i| c + i).collect());
        }
        let ids = (2..2 + n).map(|i| c + i).collect();
        assert_eq!(
            east(&mut m, c, Some((1, ids))),
            Some(if n == 4 { 1 } else { 3 })
        );
        assert_eq!(
            m.pending.values().map(Vec::len).sum::<usize>(),
            if n == 4 { 64 } else { 60 }
        );
    }
}

#[test]
fn travel_keeps_admission_step_limit_across_authorization() {
    let (mut m, start) = base();
    m.capacities.push((2, 1, 10, [7; 32], (20, 64, 8, 12, 1)));
    let path = (2, vec![1]); // east, west
    let (_, fare) = m.validate_route(start, &path).unwrap();
    let mut trip = |opened| {
        m.travel_request(
            (A, 2),
            1,
            (start, 0),
            Some(path.clone()),
            None,
            QUOTE,
            fare,
            10,
            opened,
            MessageId::zero(),
            GOV,
        )
    };
    assert_eq!(trip(11), None);
    assert_eq!(trip(10), None);
    assert_eq!(trip(9), Some(2));
    assert_eq!(m.travel.fares, fare);
}

#[test]
fn governance_cannot_move_an_existing_sample_or_refund_height() {
    let (mut m, c) = base();
    m.lifecycle.governance = GOV;
    let effective = 2 + lifecycle::NOTICE;
    let r = m.rules.at(1);
    let mut windows = r.windows();
    windows.1 = 7;
    windows.5 = 2;
    windows.6 = 3;
    assert!(m.schedule_rules(
        WORLD,
        GOV,
        2,
        [55; 32],
        r.id,
        effective,
        r.prices(),
        r.burns(),
        windows
    ));
    let opening = effective - r.window;
    let fare = m.entry_cost(c + 1).unwrap();
    assert_eq!(
        m.travel_request(
            (A, 2),
            1,
            (c, 0),
            Some((1, vec![1])),
            Some((1, vec![c + 2])),
            QUOTE,
            fare + FEE,
            opening,
            opening,
            MessageId::new([5; 32]),
            GOV
        ),
        Some(1)
    );
    let expires = effective + 4 + 1 + 8;
    assert_eq!(m.funds.orders[&(A, 2)].terms.6, expires);
    assert_eq!(
        m.sample_at(1).unwrap().extra.terms,
        (effective + 1, effective + 5, 1)
    );
    assert_eq!(m.rules.at(effective).id, 2);
    assert_eq!(m.round_rules().id, 1);
    assert!(m.expire_round(1, expires - 1).is_none());
    assert_eq!(m.expire_round(1, expires), Some(vec![(A, 2)]));
    finish(&mut m, (A, 2), expires);
    assert_eq!(m.receipts[&(A, 2)].5, FEE);
    assert!(m.open_round(expires + 1));
    assert_eq!(m.round_rules().id, 2);
    assert_eq!(m.deadline, expires + 8);
    assert_eq!(m.expiry(), expires + 14);
}
