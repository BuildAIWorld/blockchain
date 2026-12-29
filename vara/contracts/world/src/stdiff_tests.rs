use super::*;

// Unnormalized Helmert coefficients. At most 64 * 255 per channel.
type Channels = [i16; 32];
struct Factors {
    sum: Channels,
    contrasts: Vec<Channels>,
}

impl Factors {
    fn project(mut samples: impl ExactSizeIterator<Item = Hash>) -> Self {
        assert!(samples.len() <= usize::from(limits::HARD.1));
        let mut sum = samples.next().expect("nonempty field").map(i16::from);
        let mut contrasts = Vec::with_capacity(samples.len());
        for (i, sample) in samples.enumerate() {
            let k = (i + 1) as i16;
            contrasts.push(core::array::from_fn(|j| {
                let next = i16::from(sample[j]);
                let coefficient = sum[j] - k * next;
                sum[j] += next;
                coefficient
            }));
        }
        Self { sum, contrasts }
    }

    fn synthesize(mut self) -> Vec<Hash> {
        let mut field = vec![[0; 32]; self.contrasts.len() + 1];
        for (i, contrast) in self.contrasts.iter().enumerate().rev() {
            let count = (i + 2) as i16;
            for j in 0..32 {
                // Prefix sum minus the contrast is exactly count times the last value.
                let last = (self.sum[j] - contrast[j]) / count;
                field[i + 1][j] = last as u8;
                self.sum[j] -= last;
            }
        }
        field[0] = self.sum.map(|x| x as u8);
        field
    }
}

fn hash(hex: &str) -> Hash {
    sails_rs::hex::decode(hex.trim_start_matches("0x"))
        .unwrap()
        .try_into()
        .unwrap()
}

#[test]
fn every_batch_size_matches_the_original_coordinate_preimage() {
    for n in 0..=usize::from(limits::HARD.1) {
        let seed = [n as u8; 32];
        let keys = (0..n).map(|j| id([-524288, -129, -128, 127, 128, 524287][j % 6], j as i32));
        for domain in [Domain::Capacity, Domain::Discoverer] {
            let mut draw = Draw::new(domain, seed);
            for key in keys.clone() {
                let expected: Hash = Blake2s256::digest((domain as u8, seed, key).encode()).into();
                assert_eq!(draw.at(key), expected);
            }
        }
        let original: Vec<Hash> = keys
            .clone()
            .map(|key| Blake2s256::digest((1u8, seed, key).encode()).into())
            .collect();
        let direct = Draw::new(Domain::Terrain, seed).field(keys);
        assert_eq!(direct, original);
        if n == 0 {
            continue;
        }
        assert_eq!(Factors::project(original.into_iter()).synthesize(), direct);
        for fill in [0, 255] {
            let mut extreme = vec![[fill; 32]; n];
            extreme[n - 1] = [255 - fill; 32];
            let projection = Factors::project(extreme.iter().copied());
            if n > 1 {
                assert_eq!(
                    projection.contrasts[n - 2],
                    [(n as i16 - 1) * (2 * fill as i16 - 255); 32]
                );
            }
            assert_eq!(projection.synthesize(), extreme);
        }
    }
}

fn axis(q: usize, k: usize) -> Vec<i64> {
    (0..q)
        .map(|i| {
            if k == 0 || i < k {
                1
            } else if i == k {
                -(k as i64)
            } else {
                0
            }
        })
        .collect()
}
fn dot(a: &[i64], b: &[i64]) -> i64 {
    assert_eq!(a.len(), b.len());
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn responses(w: &Geography, key: CoordinateKey, r: Hash) -> Vec<i64> {
    let p = &w.plots[&key];
    let s = p.surface;
    let mut v: Vec<_> = r.into_iter().map(i64::from).collect();
    for (height, trend) in w.corners(key) {
        v.extend([i64::from(height), i64::from(trend)]);
    }
    v.extend([s.height, s.relief, s.forest, s.vein, i32::from(p.habitat.2)].map(i64::from));
    v.extend(p.initial.map(i64::from));
    v.extend([
        i64::from(s.shore),
        i64::from(p.flow.1.unwrap_or(0)),
        i64::from(p.flow.2.map_or(0, |x| x.1)),
        i64::from(p.flow.1.is_some()),
        i64::from(p.flow.2.is_some()),
    ]);
    for (value, count) in [
        (p.elevation + 2, 7),
        (s.water as i8, 4),
        (p.habitat.0 as i8, 16),
        (p.habitat.1 as i8, 3),
        (p.flow.0 as i8, 7),
        (p.flow.2.map_or(4, |x| x.0) as i8, 5),
    ] {
        assert!((0..count).contains(&value));
        v.extend((0..count).map(|k| i64::from(k == value)));
    }
    v
}

// EXP-0006 time inputs 1..3. Reuse the draws, not the historical map.
fn times() -> [Hash; 3] {
    [
        "98cb80bd8b10283010bddc7475c858f2ce76900a1e1fe2b4acde46a8625e88c2",
        "f9160b08fc3aa332f650a6409225c0d412631d08e786ff78502a82f56f45438b",
        "afd761921895fe46595dda2b09420982dadfaad2325fd54cd19d389b8674a727",
    ]
    .map(hash)
}

#[test]
fn all_center_slots_follow_time_across_translations() {
    let mut previous: Option<Geography> = None;
    for seed in times() {
        let base = Geography::create(seed);
        assert_eq!(base.centers.len(), 9);
        for (slot, &k) in base.centers.iter().enumerate() {
            let expected: Hash = Blake2s256::digest((3u8, seed, slot as u64).encode()).into();
            let mut isolated = Geography::default();
            isolated.start_field(k, &expected);
            assert_eq!(base.corners(k), isolated.corners(k));
            if let Some(ref old) = previous {
                assert_ne!(base.corners(k), old.corners(k));
            }
        }
        for (dx, dy) in [
            (1000, 300000),
            (-500000, -500000),
            (3000, 4000),
            (400000, 510000),
            (0, -190000),
            (200000, 0),
            (-132, 7),
            (1, 1),
        ] {
            let sites: Vec<_> = base
                .centers
                .iter()
                .map(|&k| {
                    let (x, y) = to_point(k);
                    (x + dx, y + dy)
                })
                .collect();
            let mut moved = Geography::unopened(&sites);
            moved.generate(seed);
            assert_eq!(moved.grid.revealed, 81);
            for (&a, &b) in base.centers.iter().zip(&moved.centers) {
                assert_eq!(base.corners(a), moved.corners(b));
                assert_eq!(base.plots[&a], moved.plots[&b]);
            }
        }
        previous = Some(base);
    }
}

// Start with a resident already at a revealed edge. Use the same registration,
// deposit and receipt path as a survey without a journey.
fn survey(
    w: &mut Geography,
    who: u8,
    at: CoordinateKey,
    ids: &[CoordinateKey],
    accepted: bool,
) -> Key {
    assert!(w.plots.contains_key(&at));
    let token = u64::from(who);
    let order = (ActorId::new([who; 32]), 1);
    w.travel.birth(token, at, 1);
    let value = rules::FEE * ids.len() as u128;
    let now = 2 + 20 * (w.round - 1);
    let result = w.travel_request(
        order,
        token,
        (at, 0),
        None,
        Some((w.round, ids.to_vec())),
        (1, 1, mobility::FARE_VERSION, mobility::FOOT, 100),
        value,
        now,
        now,
        MessageId::new([who; 32]),
        ActorId::new([9; 32]),
    );
    assert_eq!(result, Some(u8::from(accepted)));
    if accepted {
        assert_eq!(w.pending[&token], ids);
    } else {
        assert!(!w.pending.contains_key(&token));
        assert_eq!(w.receipts[&order].5, value);
    }
    order
}

#[test]
fn independent_fronts_merge_in_world_order_with_scarce_stocks() {
    // Disjoint vertex neighborhoods and freshwater counters. The two columns
    // interleave in world order even though their regions are far apart.
    let run = |slots: &[usize], budget: [u64; 2]| {
        let mut w = Geography::unopened(&[(-2048, 0), (2048, 0)]);
        w.generate([7; 32]);
        w.round = 1;
        w.wood = w.wood.min(budget[0]);
        w.ore = w.ore.min(budget[1]);
        for &slot in slots {
            let (x, y) = to_point(w.centers[slot]);
            let line = core::array::from_fn::<_, 8, _>(|i| id(x + 2, y + i as i32));
            survey(&mut w, slot as u8 + 1, id(x + 1, y), &line, true);
        }
        w.settle([3; 32], 10, 12);
        w
    };
    let budget = [20, 15];
    let whole = run(&[0, 1], budget);
    // A region-by-region deduction would spend more on the western column
    // before reaching the east. Both columns get a share of the first row.
    assert_eq!(whole.plots[&id(-2046, 0)].initial, [9, 5]);
    assert_eq!(whole.plots[&id(2050, 0)].initial, [9, 8]);
    assert_eq!(whole.plots[&id(-2046, 1)].initial, [2, 2]);
    let workers = [1, 0].map(|slot| {
        std::thread::spawn(move || {
            let w = run(&[slot], [WOOD, ORE]);
            let rows: Vec<_> = w
                .plots
                .iter()
                .filter(|(_, p)| p.round == 1)
                .map(|(&k, p)| (k, p.clone(), w.corners(k)))
                .collect();
            (slot, w.springs, rows)
        })
    });
    let mut merged = BTreeMap::new();
    for worker in workers {
        let (slot, springs, rows) = worker.join().unwrap();
        assert_eq!(springs[slot], whole.springs[slot]);
        assert_eq!(springs[1 - slot], 0);
        for (k, plot, corners) in rows {
            assert_eq!(corners, whole.corners(k));
            assert!(merged.insert(k, plot).is_none());
        }
    }
    assert_eq!(merged.len(), 16);
    let mut left = budget;
    for (k, mut plot) in merged {
        for (amount, available) in plot.initial.iter_mut().zip(&mut left) {
            *amount = u64::from(*amount).min(*available) as u32;
            *available -= u64::from(*amount);
        }
        assert_eq!(plot, whole.plots[&k]);
    }
    assert_eq!(left, [whole.wood, whole.ore]);
    assert_eq!(left, [0, 0]);
}

#[test]
fn disjoint_fronts_sharing_a_freshwater_counter_must_stay_together() {
    let run = |include_west| {
        let mut w = Geography::unopened(&[(0, 0)]);
        w.generate([1; 32]);
        w.round = 1;
        // Reach 62 by issuing real cells, without assigning the counter.
        for x in -1..=1 {
            let line = core::array::from_fn::<_, 20, _>(|i| id(x, 2 + i as i32));
            survey(&mut w, (x + 2) as u8, id(x, 1), &line, true);
        }
        survey(&mut w, 4, id(0, -1), &[id(0, -2), id(0, -3)], true);
        w.settle([1; 32], 10, 12);
        assert_eq!(w.springs[0], 62);
        if include_west {
            survey(&mut w, 5, id(-1, 0), &[id(-2, 0)], true);
        }
        survey(&mut w, 6, id(1, 0), &[id(2, 0)], true);
        w.settle([2; 32], 30, 32);
        (w.springs[0], w.plots[&id(2, 0)].surface.water)
    };
    assert_eq!(run(false), (63, 1));
    assert_eq!(run(true), (64, 2));
}

#[test]
fn crossed_terrain_has_orthogonal_contributions_and_nonzero_interaction() {
    let origin = hash("1b7eee9c929127ca12a812e3c8456187e2f449d0cfdf80a378512b487bf32a2d");
    let mut data = Vec::new();
    for seed in times() {
        let mut w = Geography::create(origin);
        let (x, y) = to_point(w.centers[0]);
        let edge = id(x - 1, y);
        let column = |x| core::array::from_fn::<_, 8, _>(|j| id(x, y - 7 + j as i32));
        let keys = column(x - 2);
        let before = (w.grid.revealed, w.wood, w.ore);
        survey(&mut w, 1, edge, &column(x - 3), false);
        assert_eq!((w.grid.revealed, w.wood, w.ore), before);
        assert_eq!(w.deadline, 0);
        let order = survey(&mut w, 2, edge, &keys, true);
        w.settle_with_terrain([1; 32], seed, 10, 12);
        assert_eq!(w.receipts[&order].3, keys);
        assert_eq!(w.grid.revealed, before.0 + 8);
        let field = Draw::new(Domain::Terrain, seed).field(keys.into_iter());
        let factors = Factors::project(field.iter().copied());
        for k in 0..8 {
            let b = axis(8, k);
            let actual = if k == 0 {
                factors.sum
            } else {
                factors.contrasts[k - 1]
            };
            for j in 0..32 {
                assert_eq!(
                    i64::from(actual[j]),
                    dot(
                        &b,
                        &field.iter().map(|r| i64::from(r[j])).collect::<Vec<_>>()
                    )
                );
            }
        }
        for (key, r) in keys.into_iter().zip(field) {
            assert_eq!(w.plots[&key].discoverer, 2);
            data.push(responses(&w, key, r));
        }
    }
    let interactions = check_contributions(&data);
    assert_eq!(interactions.len(), 49);
    assert!(
        interactions.contains(&40),
        "height must retain the time-position interaction"
    );
}

#[test]
fn reloaded_boundary_preserves_the_crossed_field_and_settlement() {
    let keys = core::array::from_fn::<_, 8, _>(|j| id(-2, j as i32 - 4));
    let mut data = Vec::new();
    for seed in times() {
        let run = |reload| {
            let mut w = Geography::unopened(&[(0, 0)]);
            w.generate([31; 32]);
            w.round = 1;
            let key = survey(&mut w, 1, id(-1, 0), &keys, true);
            if reload {
                // Pack, clear and restore just the registered two-cell margin.
                w.release_read();
                assert_eq!(w.plots.len(), 6);
                assert!(!w.plots.contains_key(&id(1, 0)));
            }
            let revenue = w.settle_with_terrain([1; 32], seed, 10, 12);
            let receipt = w.receipts[&key].clone();
            assert_eq!(receipt.3, keys);
            let mut draw = Draw::new(Domain::Terrain, seed);
            let rows = keys.map(|k| responses(&w, k, draw.at(k)));
            (rows, receipt, revenue, w.burn, w.wood, w.ore, w.springs)
        };
        let reloaded = run(true);
        assert_eq!(reloaded, run(false));
        data.extend(reloaded.0);
    }
    assert!(check_contributions(&data).contains(&40));
}

#[test]
fn activity_and_prior_boundary_change_only_their_own_inputs() {
    // Same fixed coordinate, same claimants. Only the last genesis seed byte
    // changes across columns, leaving the nine center coordinates unchanged.
    let mut data = Vec::new();
    let mut draws = Vec::new();
    let mut ledger = None;
    for count in 0..3u8 {
        for boundary in 0..8u8 {
            let mut genesis = [7; 32];
            genesis[31] = boundary;
            let mut w = Geography::create(genesis);
            let edge = w.centers[0] + 1;
            let key = edge + 1;
            let anchors: Vec<_> = w.vertices.iter().map(|(&k, &v)| (k, v)).collect();
            let old: Vec<_> = w.plots.iter().map(|(&k, v)| (k, v.clone())).collect();
            let orders = [1, 2].map(|who| survey(&mut w, who, edge, &[key], true));
            let record = w.sample_mut(1).unwrap();
            for i in 1..=count {
                let source = ActorId::new([3; 32]);
                let order = (ActorId::new([4; 32]), u128::from(i));
                let notice = (3, MessageId::new([i; 32]), order, 3, 4, [i; 32]);
                assert!(record.extra.insert(source, 5, notice));
                assert!(!record.extra.insert(source, 6, notice));
            }
            // Synthetic verifier callback, with no signature verification in World.
            record.first = Some((10, 1, [7; 32]));
            record.last = Some((12, 1, [8; 32]));
            record.sealed_ms = sampling::GENESIS;
            let (seed, terrain, source) = record
                .finish(
                    [5; 32],
                    1,
                    10,
                    3,
                    [[9; 16]; 3],
                    12,
                    8,
                    sampling::GENESIS + 6000,
                )
                .unwrap();
            let sample = Draw::new(Domain::Terrain, terrain).at(key);
            if boundary == 0 {
                assert!(draws.iter().all(|&(l, r)| terrain != l && sample != r));
                draws.push((terrain, sample));
            }
            assert_eq!(draws[count as usize], (terrain, sample));
            let revenue = w.settle_with_terrain(seed, terrain, source, 12);
            for (i, order) in orders.iter().enumerate() {
                let receipt = &w.receipts[order];
                if w.plots[&key].discoverer == i as u64 + 1 {
                    assert_eq!(receipt.3, [key]);
                    assert_eq!((receipt.4, receipt.5), (rules::FEE, 0));
                } else {
                    assert!(receipt.3.is_empty());
                    assert_eq!((receipt.4, receipt.5), (0, rules::FEE));
                }
            }
            let result = (seed, key, w.plots[&key].discoverer, revenue, w.burn);
            assert_eq!(*ledger.get_or_insert(result), result);
            for (k, point) in anchors {
                assert_eq!(w.vertices[&k], point);
            }
            for (k, p) in old {
                assert_eq!(w.plots[&k], p);
            }
            data.push(responses(&w, key, sample));
        }
    }
    let interactions = check_contributions(&data);
    assert_eq!(interactions.len(), 11);
    assert!(
        interactions.iter().all(|&column| column >= 32),
        "the boundary cannot change R"
    );
}

fn check_contributions(data: &[Vec<i64>]) -> Vec<usize> {
    assert_eq!(data.len(), 24);
    assert!(data.iter().all(|v| v.len() == 94));
    // Tensor products of the time and space contrasts, including the intercept.
    let mut basis = Vec::<Vec<i64>>::new();
    for i in 0..3 {
        for j in 0..8 {
            let a = axis(3, i);
            let b = axis(8, j);
            let row: Vec<_> = (0..24).map(|k| a[k / 8] * b[k % 8]).collect();
            assert!(dot(&row, &row) > 0);
            for prior in &basis {
                assert_eq!(dot(prior, &row), 0);
            }
            basis.push(row);
        }
    }
    // 5040 is a common multiple of all squared norms. No floating point.
    const SCALE: i64 = 5040;
    let mut interactions = Vec::new();
    for column in 0..data[0].len() {
        let y: Vec<_> = data.iter().map(|v| v[column]).collect();
        let mut parts = [[0i64; 24]; 4];
        for (k, b) in basis.iter().enumerate() {
            let norm = dot(b, b);
            assert_eq!(SCALE % norm, 0);
            let weight = dot(&y, b) * (SCALE / norm);
            let group = usize::from(k >= 8) + 2 * usize::from(k % 8 != 0);
            for (p, x) in parts[group].iter_mut().zip(b) {
                *p += x * weight;
            }
        }
        for i in 0..4 {
            for j in 0..i {
                assert_eq!(dot(&parts[i], &parts[j]), 0);
            }
        }
        let spatial = core::array::from_fn::<_, 24, _>(|k| parts[2][k] + parts[3][k]);
        assert_eq!(dot(&parts[1], &spatial), 0);
        let total = y.iter().sum::<i64>();
        for (k, value) in y.iter().enumerate() {
            assert_eq!(parts.iter().map(|p| p[k]).sum::<i64>(), SCALE * value);
            // Independently check the definition of both main effects and the
            // zero-mean spatial residual at every time level.
            let row = y[k / 8 * 8..k / 8 * 8 + 8].iter().sum::<i64>();
            let col = y.iter().skip(k % 8).step_by(8).sum::<i64>();
            assert_eq!(parts[0][k], SCALE * total / 24);
            assert_eq!(parts[1][k], SCALE * row / 8 - parts[0][k]);
            assert_eq!(parts[2][k], SCALE * col / 3 - parts[0][k]);
            assert_eq!(parts[2][k] + parts[3][k], SCALE * value - SCALE * row / 8);
        }
        if parts[3].iter().any(|&v| v != 0) {
            interactions.push(column);
        }
    }
    println!(
        "3x8 grid, {} responses, {} nonzero interactions",
        data[0].len(),
        interactions.len()
    );
    interactions
}
