use super::*;

#[test]
fn edge_snapshot_is_bounded_and_cannot_chain_through_a_batch() {
    let mut state = Country::default();
    let owner = ActorId::from([2u8; 32]);
    assert!(origin(73));
    assert_eq!(state.accept(owner, 1, 1, vec![52, 52, 31, 73]), vec![52]);
    assert!(!state.eligible(51));
    assert!(!state.eligible(WIDTH * HEIGHT));
    assert!(!state.eligible(u16::MAX));
    assert!(!neighbors(WIDTH).any(|id| id == WIDTH - 1));
    state.deadline = 12;
    assert!(state.accept(owner, 1, 12, vec![52]).is_empty());
    assert!(state.accept(owner, 2, 1, vec![52]).is_empty());
    assert!(state.accept(owner, 1, 1, vec![52; 5]).is_empty());
    state.pending.insert(owner, vec![52]);
    assert!(state.accept(owner, 1, 11, vec![52]).is_empty());
    state.settle([5; 32], 12);
    assert!(!state.eligible(52));
    assert!(state.eligible(31));
    assert!(state.accept(owner, 1, 13, vec![31]).is_empty());
}

#[test]
fn competition_is_replayable_and_independent_of_submission_order() {
    let a = ActorId::from([1u8; 32]);
    let b = ActorId::from([2u8; 32]);
    for seed in 0..64 {
        let settle = |order: [ActorId; 2]| {
            let mut state = Country::default();
            for owner in order {
                state.pending.insert(owner, vec![52, 69, 70]);
            }
            let (charged, refunds) = state.settle([seed; 32], 123);
            assert_eq!(
                charged + refunds.iter().map(|r| r.1).sum::<u128>(),
                6 * FULL
            );
            assert_eq!(state.plots.len(), 3);
            for owner in order {
                let cost: u128 = state
                    .plots
                    .values()
                    .filter(|p| p.discoverer == owner)
                    .map(|p| if p.private { FULL } else { PUBLIC })
                    .sum();
                assert_eq!(state.last[&owner].2, cost);
            }
            assert_eq!(state.evidence[&1], ([seed; 32], 123));
            state.plots
        };
        assert_eq!(settle([a, b]), settle([b, a]));
    }
}

#[test]
fn finite_world_conserves_resources_and_never_rewrites_a_plot() {
    let mut state = Country::default();
    let owner = ActorId::from([3u8; 32]);
    let mut previous = BTreeMap::new();
    loop {
        let batch: Vec<_> = (0..WIDTH * HEIGHT)
            .filter(|id| state.eligible(*id))
            .take(MAX_BATCH)
            .collect();
        if batch.is_empty() {
            break;
        }
        state.pending.insert(owner, batch);
        state.settle([state.round as u8; 32], 5);
        for (id, plot) in previous {
            assert_eq!(state.plots[&id], plot)
        }
        previous = state.plots.clone();
    }
    assert_eq!(state.plots.len(), 248);
    let plots = state.plots.values();
    assert_eq!(
        plots.clone().map(|p| p.wood).sum::<u16>() + state.wood,
        WOOD
    );
    assert_eq!(plots.clone().map(|p| p.ore).sum::<u16>() + state.ore, ORE);
    assert!(plots.clone().any(|p| p.elevation <= 0));
    assert!(
        plots
            .filter(|p| p.elevation <= 0)
            .all(|p| p.wood == 0 && !p.private)
    );
}
