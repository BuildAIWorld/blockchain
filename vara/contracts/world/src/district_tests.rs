use super::*;
use sails_rs::gstd::services::Service;

fn world() -> World {
    World {
        binding: Binding::test_binding(WORLD),
        origin: Default::default(),
        state: Default::default(),
    }
}

fn register(world: &World, token: u64, plot: Id) {
    let mut state = world.state.borrow_mut();
    state.travel.birth(token, plot, 1);
    state
        .travel
        .appearance
        .insert(token, ("旅人".into(), 24, 1));
}

// Exercise the same pair of updates as travel_request at a chosen district seam.
fn relocate(world: &World, token: u64, plot: Id, at: u32) {
    let mut state = world.state.borrow_mut();
    let travel = &mut state.travel;
    let from = travel.position(token).unwrap().0;
    travel.arrive(token, (ActorId::new([1; 32]), at.into()), plot, 1, at);
    travel.neighborhood.place(token, Some(from), plot);
}

#[test]
fn district_cursor_is_exclusive_across_moves_and_empty_regions() {
    let w = world();
    let n = Neighborhood(&w).expose(7);
    let start = id(-64, -1);
    for token in (1..=65).rev() {
        register(&w, token, start);
    }
    assert_eq!(n.activity(), 65);
    for (cursor, expected) in [(0, 1..=32), (32, 33..=64), (64, 65..=65)] {
        let (version, count, rows) = n.district(-1, -1, cursor);
        assert_eq!((version, count), (65, 65));
        assert!(rows.iter().map(|row| row.0).eq(expected));
    }
    assert!(n.district(-1, -1, u64::MAX).2.is_empty());
    let same = id(-63, -1);
    relocate(&w, 33, same, 2);
    let (v, count, rows) = n.district(-1, -1, 32);
    assert_eq!((v, count), (66, 65));
    assert_eq!(rows[0], (33, same, 1, 2, "旅人".into(), 24, 1));
    relocate(&w, 33, id(-63, 0), 3);
    let (v, count, rows) = n.district(-1, -1, 33);
    assert_eq!((v, count), (67, 64));
    assert!(rows.iter().map(|row| row.0).eq(34..=65));
    assert_eq!(n.district(-1, -1, 32).2, rows);
    assert_eq!(
        n.district(-1, 0, 0),
        (67, 1, vec![(33, id(-63, 0), 2, 3, "旅人".into(), 24, 1)])
    );
    relocate(&w, 33, same, 4);
    assert_eq!(n.district(-1, 0, 0), (0, 0, vec![]));
    let (v, count, rows) = n.district(-1, -1, 32);
    assert_eq!((n.activity(), v, count), (68, 68, 65));
    assert_eq!(rows[0], (33, same, 3, 4, "旅人".into(), 24, 1));
    assert!(rows.iter().map(|row| row.0).eq(33..=64));
}

#[test]
fn unrelated_regions_do_not_advance_on_a_crossing() {
    let w = world();
    let n = Neighborhood(&w).expose(7);
    register(&w, 1, id(63, 0));
    register(&w, 2, id(64, 0));
    register(&w, 3, id(-65, 0));
    let before = n.district(-2, 0, 0);
    relocate(&w, 1, id(64, 0), 2);
    assert_eq!(n.district(0, 0, 0), (0, 0, vec![]));
    assert_eq!(n.district(-2, 0, 0), before);
    let (v, count, rows) = n.district(1, 0, 0);
    assert_eq!((v, count), (4, 2));
    assert_eq!(rows[0].0, 1);
    assert_eq!(rows[1].0, 2);
}

// Measure host time separately from Gear. Keep the same token, cursor, number
// of operations and neighboring plots at each population size.
#[test]
#[ignore = "release-mode district scaling diagnostic"]
fn crowded_district_cost() {
    use std::{hint::black_box, time::Instant};

    const STEPS: u32 = 2048;
    let home = id(-1, -1);
    for size in [32, 1024, 32768] {
        let w = world();
        let n = Neighborhood(&w).expose(7);
        for token in 1..=size {
            register(&w, token, home);
        }
        let mut at = 1;
        for (name, to) in [("local", id(-2, -1)), ("cross", id(0, -1))] {
            let mut samples = Vec::new();
            for _ in 0..5 {
                let start = Instant::now();
                for step in 0..STEPS {
                    at += 1;
                    relocate(&w, 1, if step % 2 == 0 { to } else { home }, at);
                }
                samples.push(start.elapsed().as_nanos() / u128::from(STEPS));
                let (v, total, rows) = n.district(-1, -1, 0);
                assert_eq!((v, total), (size + u64::from(at - 1), size));
                assert_eq!(n.activity(), v);
                assert_eq!(
                    rows[0],
                    (1, home, u64::from(at - 1), at, "旅人".into(), 24, 1)
                );
                assert!(rows.iter().map(|r| r.0).eq(1..=32));
                assert_eq!(n.district(0, -1, 0), (0, 0, vec![]));
            }
            samples.sort_unstable();
            println!(
                "district {size} {name} median_ns={} batches={samples:?}",
                samples[2]
            );
        }
        let mut samples = Vec::new();
        for _ in 0..5 {
            let start = Instant::now();
            for _ in 0..STEPS {
                black_box(n.district(-1, -1, black_box(size - 32)));
            }
            samples.push(start.elapsed().as_nanos() / u128::from(STEPS));
        }
        samples.sort_unstable();
        println!(
            "district {size} page median_ns={} batches={samples:?}",
            samples[2]
        );
        let mut cursor = 0;
        while cursor < size {
            let (v, total, page) = n.district(-1, -1, cursor);
            assert_eq!((v, total), (n.activity(), size));
            assert!(page.iter().map(|row| row.0).eq(cursor + 1..=cursor + 32));
            cursor += 32;
        }
        assert!(n.district(-1, -1, cursor).2.is_empty());

        // The same seam with every other resident in a distinct later district.
        // Emptying the first district must not touch the remaining rows.
        let sparse = world();
        register(&sparse, 1, home);
        let plot = |serial: u64| id((serial % 256) as i32 * 64, (serial / 256) as i32 * 64);
        for serial in 2..=size {
            register(&sparse, serial, plot(serial));
        }
        let view = Neighborhood(&sparse).expose(7);
        let mut samples = Vec::new();
        for batch in 0..5 {
            let start = Instant::now();
            for step in 0..STEPS {
                let to = if step % 2 == 0 { id(0, -1) } else { home };
                relocate(&sparse, 1, to, 2 + batch * STEPS + step);
            }
            samples.push(start.elapsed().as_nanos() / u128::from(STEPS));
            let version = size + u64::from((batch + 1) * STEPS);
            assert_eq!(view.activity(), version);
            assert_eq!(view.district(-1, -1, 0).0, version);
            assert_eq!(view.district(0, -1, 0), (0, 0, vec![]));
        }
        samples.sort_unstable();
        println!(
            "district {size} dispersed median_ns={} batches={samples:?}",
            samples[2]
        );
        for serial in 2..=size {
            let (x, z) = zone(plot(serial));
            let (version, count, rows) = view.district(x, z, 0);
            assert_eq!((version, count), (serial, 1));
            assert_eq!(rows, [(serial, plot(serial), 0, 1, "旅人".into(), 24, 1)]);
        }
        for (name, state) in [("dense", &w), ("dispersed", &sparse)] {
            let bytes = state.state.borrow().travel.neighborhood.encoded_size();
            println!("index {size} {name} scale_bytes={bytes}");
        }
    }
}

#[test]
fn sparse_words_do_not_skip_neighbors_or_wrap_at_maximum_cursor() {
    let w = world();
    let n = Neighborhood(&w).expose(7);
    let serials = [1, 62, 63, 64, 65, 127, 128, 4097, u64::MAX - 1, u64::MAX];
    for &token in serials.iter().rev() {
        register(&w, token, id(-1, 0));
    }
    for cursor in [
        0,
        1,
        60,
        62,
        63,
        64,
        65,
        126,
        127,
        128,
        129,
        4096,
        u64::MAX - 1,
        u64::MAX,
    ] {
        let (_, total, rows) = n.district(-1, 0, cursor);
        assert_eq!(total, serials.len() as u64);
        assert!(
            rows.iter()
                .map(|p| p.0)
                .eq(serials.into_iter().filter(|&x| x > cursor))
        );
    }
    // Empty a whole word, then reinsert its highest bit into the old district.
    for (i, token) in [64, 65, 127].into_iter().enumerate() {
        relocate(&w, token, id(0, 0), i as u32 + 2);
    }
    assert_eq!(n.district(-1, 0, 63).2[0].0, 128);
    relocate(&w, 127, id(-1, 0), 5);
    assert_eq!(n.district(-1, 0, 63).2[0].0, 127);
    assert_eq!(n.district(0, 0, 0).1, 2);
    assert_eq!(n.district(i32::MAX, 0, 0), (0, 0, vec![]));
}

#[test]
fn mixed_moves_match_every_page_and_last_change_of_each_district() {
    let w = world();
    let n = Neighborhood(&w).expose(7);
    let plots = [id(-1, -1), id(-2, -1), id(-1, 0), id(0, -1), id(0, 0)];
    let regions = [(-1, -1), (-1, 0), (0, -1), (0, 0)];
    let mut versions = [0; 4];
    let mut current = vec![(plots[0], 0u64, 1u32); 137];
    let index = |plot| regions.iter().position(|&r| r == zone(plot)).unwrap();
    for token in 1..=137 {
        register(&w, token, plots[0]);
    }
    versions[0] = 137;
    for step in 1..=1024u32 {
        let person = (step as usize * 71) % current.len();
        let dest = plots[(step as usize * 11 + person) % plots.len()];
        let (from, revision, _) = current[person];
        let version = 137 + u64::from(step);
        versions[index(from)] = version;
        versions[index(dest)] = version;
        current[person] = (dest, revision + 1, step + 1);
        relocate(&w, person as u64 + 1, dest, step + 1);
        assert_eq!(n.activity(), version);
        for (i, &(x, z)) in regions.iter().enumerate() {
            let expected: Vec<_> = current
                .iter()
                .enumerate()
                .filter(|(_, (plot, ..))| zone(*plot) == (x, z))
                .map(|(j, &(plot, rev, at))| {
                    (j as u64 + 1, plot, rev, at, "旅人".to_string(), 24, 1)
                })
                .collect();
            let mut cursor = 0;
            for chunk in expected.chunks(32) {
                let (v, count, rows) = n.district(x, z, cursor);
                assert_eq!((v, count), (versions[i], expected.len() as u64));
                assert_eq!(rows, chunk);
                cursor = rows.last().unwrap().0;
            }
            let v = if expected.is_empty() { 0 } else { versions[i] };
            assert_eq!(n.district(x, z, cursor), (v, expected.len() as u64, vec![]));
        }
    }
}
