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

fn responses(w: &Geography, key: Id, r: Hash) -> Vec<i64> {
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
        i64::from(p.sale),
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

#[test]
fn crossed_terrain_has_orthogonal_contributions_and_nonzero_interaction() {
    // EXP-0006 sealed time inputs 1..3 crossed with the first admitted frontier.
    // All rows use the current algorithm. Restore the same genesis before each row.
    let origin = hash("1b7eee9c929127ca12a812e3c8456187e2f449d0cfdf80a378512b487bf32a2d");
    let seeds = [
        "98cb80bd8b10283010bddc7475c858f2ce76900a1e1fe2b4acde46a8625e88c2",
        "f9160b08fc3aa332f650a6409225c0d412631d08e786ff78502a82f56f45438b",
        "afd761921895fe46595dda2b09420982dadfaad2325fd54cd19d389b8674a727",
    ];
    let keys = core::array::from_fn::<_, 8, _>(|j| id(-99, -87 + j as i32));
    let mut data = Vec::new();
    for seed in seeds {
        let mut w = Geography::create(origin);
        let field = Draw::new(Domain::Terrain, hash(seed)).field(keys.into_iter());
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
        w.extend(keys.into_iter().zip(field.iter().copied()));
        for (key, r) in keys.into_iter().zip(field) {
            let p = w.issue(key, 2, r, 1);
            w.plots.insert(key, p);
            data.push(responses(&w, key, r));
        }
    }
    let interactions = check_contributions(&data);
    assert_eq!(interactions.len(), 50);
    assert!(
        interactions.contains(&40),
        "height must retain the time-position interaction"
    );
}

#[test]
fn activity_and_prior_boundary_change_only_their_own_inputs() {
    // Same fixed coordinate, same claimants. Only the last genesis seed byte
    // changes across columns, leaving the twelve center coordinates unchanged.
    let mut data = Vec::new();
    let mut draws = Vec::new();
    let mut ledger = None;
    for count in 0..3u8 {
        for boundary in 0..8u8 {
            let mut genesis = [7; 32];
            genesis[31] = boundary;
            let mut w = Geography::create(genesis);
            assert!(w.open_round(2));
            let key = w.centers[0] + 2;
            let anchors = w.vertices.clone();
            let old = w.plots.clone();
            for token in 1..=2 {
                w.pending.insert(token, vec![key]);
            }
            let record = w.samples.get_mut(&1).unwrap();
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
    assert_eq!(interactions.len(), 6);
    assert!(
        interactions.iter().all(|&column| column >= 32),
        "the boundary cannot change R"
    );
}

fn check_contributions(data: &[Vec<i64>]) -> Vec<usize> {
    assert_eq!(data.len(), 24);
    assert!(data.iter().all(|v| v.len() == 95));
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
