// Offline generation workload. The map below substitutes for message delivery,
// never for an unsettled result. No simulated signature or account balances.
use super::*;
use std::time::Instant;

// Stream a dense square in coordinate order. Only two previous rows, the
// current prefix and the already revealed genesis islands can affect a batch.
#[test]
#[ignore = "write a new region fixture to WORLD_REGION_ROWS"]
fn export_dense_terrain() {
    use std::io::{BufWriter, Write};
    let path = std::env::var_os("WORLD_REGION_ROWS").expect("new output file");
    let width = 1024usize;
    let mut file = BufWriter::new(std::fs::File::create_new(path).unwrap());
    let mut digest = Blake2s256::new();
    let mut s = Geography::unopened(&[(1, 1), (1, width as i32 - 2)]);
    s.generate([31; 32]);
    let genesis: BTreeMap<_, _> = s.plots.keys().map(|&k| (k, s.pack(k))).collect();
    assert_eq!(genesis.len(), 18);
    s.round = 1;
    s.release_read();
    let mut stock = [0u64; 2];
    let mut rows = vec![vec![[[0u8; 23]; 2]; width]; 3];
    let start = Instant::now();
    for y in 0..width {
        let key = |x: usize, y: usize| id(x as i32, y as i32);
        let mut x = 0;
        while let Some(&row) = genesis.get(&key(x, y)) {
            rows[2][x] = row;
            x += 1;
        }
        while x < width {
            let end = (x + 20).min(width);
            let mut anchors = Vec::new();
            for j in y.saturating_sub(2)..=(y + 2).min(width - 1) {
                for i in x.saturating_sub(2)..(end + 2).min(width) {
                    let k = key(i, j);
                    if j < y || (j == y && i < x) {
                        anchors.push((k, rows[j + 2 - y][i]));
                    } else if let Some(&row) = genesis.get(&k) {
                        anchors.push((k, row));
                    }
                }
            }
            s.restore(anchors);
            let ids: Vec<_> = (x..end).map(|i| key(i, y)).collect();
            assert!(s.eligible(ids[0]) && ids.iter().all(|k| !s.plots.contains_key(k)));
            let t = s.round;
            assert!(s.open_round(10 + 20 * t));
            s.pending.insert(1, ids);
            s.settle(Blake2s256::digest(t.to_le_bytes()).into(), 5, 22 + 20 * t);
            for i in x..end {
                rows[2][i] = s.pack(key(i, y));
            }
            s.release_read();
            s.atlas.rounds.clear();
            s.atlas.sealed = t;
            s.samples.clear();
            x = end;
        }
        for row in &rows[2] {
            stock[0] += u64::from(row[0][16]);
            stock[1] += u64::from(row[0][17]);
        }
        let bytes = rows[2].as_flattened().as_flattened();
        file.write_all(bytes).unwrap();
        digest.update(bytes);
        rows.rotate_left(1);
    }
    file.flush().unwrap();
    assert_eq!(s.grid.revealed, (width * width) as u64);
    assert_eq!([s.wood + stock[0], s.ore + stock[1]], [WOOD, ORE]);
    println!(
        "cells={} rounds={} stock={stock:?} hash={} elapsed={:?}",
        s.grid.revealed,
        s.round - 1,
        sails_rs::hex::encode(digest.finalize()),
        start.elapsed()
    );
}

fn run(shape: &str, size: usize) {
    let mut s = Geography::create([31; 32]);
    let origins = match shape {
        "multi" => vec![0, 2, 6, 8],
        _ => vec![8],
    };
    let mut cold = BTreeMap::new();
    let mut stock = [0u64; 2];
    let mut scopes = BTreeMap::new();
    let mut commit = |s: &mut Geography, cold: &mut BTreeMap<CoordinateKey, Row>, t| {
        s.stage(t);
        for &k in &s.regions.pending {
            let row = s.pack(k);
            assert!(cold.insert(k, row).is_none());
            *scopes.entry(region(k).unwrap()).or_insert(0u32) += 1;
            for (sum, n) in stock.iter_mut().zip(s.plots[&k].initial) {
                *sum += u64::from(n);
            }
        }
        s.regions.pending.clear();
        s.release_read();
        assert!(s.vertices.is_empty() && s.plots.is_empty());
        // Retire closed inputs. History is measured separately.
        s.atlas.rounds.clear();
        s.atlas.sealed = t;
        s.samples.clear();
        assert_eq!(s.grid.revealed, cold.len() as u64);
        assert_eq!([s.wood + stock[0], s.ore + stock[1]], [WOOD, ORE]);
        scopes.len()
    };
    commit(&mut s, &mut cold, 0);
    let mut positions = vec![0; origins.len()];
    let mut peak = 0;
    let start = Instant::now();
    for goal in [10_000, 100_000, 1_000_000] {
        while cold.len() < goal {
            let t = s.round;
            let i = (t as usize - 1) % origins.len();
            let (x, z) = coords(s.centers[origins[i]]).unwrap();
            let width = match shape {
                "corridor" => 500_000,
                "multi" => 500,
                _ => 1000,
            };
            let mut ids = Vec::new();
            for _ in 0..size.min(goal - cold.len()) {
                let n = positions[i];
                positions[i] += 1;
                let line = n / width;
                let column = if line % 2 == 0 {
                    n % width
                } else {
                    width - 1 - n % width
                };
                let k = id(x + x.signum() * (column + 2), z + z.signum() * line);
                assert!(
                    !cold.contains_key(&k)
                        && neighbors(k).any(|a| cold.contains_key(&a) || ids.contains(&a))
                );
                ids.push(k);
            }
            let mut keys = vec![];
            halo(&mut keys, &ids);
            keys.sort_unstable();
            keys.dedup();
            s.restore(
                keys.into_iter()
                    .filter_map(|k| cold.get(&k).map(|v| (k, *v)))
                    .collect(),
            );
            s.pending.insert(i as u64 + 1, ids);
            assert!(s.open_round(10 + 20 * t));
            s.settle(Blake2s256::digest(t.to_le_bytes()).into(), 5, 22 + 20 * t);
            peak = peak.max(s.plots.len());
            let regions = commit(&mut s, &mut cold, t);
            if cold.len() == goal {
                println!(
                    "{shape} batch={size} cells={goal} regions={regions} rounds={t} hot={peak} elapsed={:?}",
                    start.elapsed()
                );
            }
        }
    }
    // Rehydrate every cell after eviction and verify a lossless round trip.
    for batch in cold.into_iter().collect::<Vec<_>>().chunks(512) {
        s.restore(batch.to_vec());
        for &(k, row) in batch {
            assert_eq!(s.pack(k), row);
        }
        s.release_read();
    }
}

#[test]
#[ignore = "six million cell generation workload"]
fn regional_generation_load() {
    for shape in ["dense", "corridor", "multi"] {
        for size in [20, 1] {
            run(shape, size)
        }
    }
}

#[test]
#[ignore = "long-lived journey, receipt and order growth"]
fn regional_ledger_load() {
    let mut s = Geography::create([31; 32]);
    let c = s.centers[0];
    s.travel.birth(1, c, 1);
    let payer = ActorId::new([8; 32]);
    let project = ActorId::new([9; 32]);
    let route = (2, vec![1]); // east, then west
    let (_, fare) = s.validate_route(c, &route).unwrap();
    for seq in 1..=1_000_000u64 {
        let key = (payer, u128::from(seq));
        let now = seq as u32 + 1;
        let message = MessageId::new(Blake2s256::digest(seq.to_le_bytes()).into());
        assert_eq!(
            s.travel_request(
                key,
                1,
                (c, seq - 1),
                Some(route.clone()),
                None,
                (1, 1, mobility::FARE_VERSION, mobility::FOOT, now + 100),
                fare,
                now,
                now,
                message,
                project,
            ),
            Some(2)
        );
        let burns = s.rules.at(now).burns();
        s.funds
            .finish(key, &s.receipts[&key], project, burns, message, now);
        if [10_000, 100_000, 1_000_000].contains(&seq) {
            assert_eq!(s.travel.position(1), Some((c, seq, now, Some(key))));
            assert!(s.funds.balanced());
            assert_eq!(s.funds.orders.len(), seq as usize);
            assert_eq!(s.receipts.len(), seq as usize);
            println!(
                "trips={seq} travel={} funds={} receipts={}",
                s.travel.encoded_size(),
                s.funds.encoded_size(),
                s.receipts.encoded_size()
            );
        }
    }
}

#[test]
#[ignore = "write and read every address in a 400M single-award directory projection"]
fn directory_load() {
    let mut d = Directory::default();
    let segments = 400_000_000u32.div_ceil(SEGMENT);
    let keys = || (1..=REGIONS).chain((0..segments).map(|r| HISTORY | r));
    let address = |r: u32| ActorId::new(Blake2s256::digest((b"directory", r).encode()).into());
    for r in keys() {
        assert!(d.actors.insert(r as u64, address(r)).is_none());
    }
    for r in keys() {
        assert_eq!(d.actors.get(&(r as u64)), Some(&address(r)));
    }
    assert_eq!(d.actors.len(), (REGIONS + segments) as usize);
    println!(
        "regions={REGIONS} history={segments} rows={} bytes={}",
        d.actors.len(),
        d.actors.encoded_size()
    );
}

// Fixed consensus samples, actual registration, activity, issuance and packed rows.
// No Gear messages or signatures are simulated here.
#[test]
fn autonomous_full_round() {
    let world = [5; 32];
    let sites: Vec<_> = [-80, 0, 80]
        .into_iter()
        .flat_map(|y| [-96, 0, 96].map(move |x| (x, y)))
        .collect();
    let mut s = Geography::unopened(&sites);
    assert!(s.start_clock(1));
    let r = s.sample_mut(0).unwrap();
    r.first = Some((6, 1, [7; 32]));
    r.last = Some((9, 1, [8; 32]));
    let (seed, land, _) = r.finish([0; 32], 0, 10, 8).unwrap();
    s.generate(land);
    assert_eq!(s.grid.revealed, 81);
    // All initial regions have acknowledged in this native fixture.
    s.deadline = 0;
    s.round = 1;
    for i in 1..=4u8 {
        let actor = ActorId::new([i; 32]);
        let token = u64::from(i);
        let (dx, dy) = [(1, 0), (0, 1), (-1, 0), (0, -1)][i as usize - 1];
        let edge = id(dx, dy);
        let cells = (2..18).map(|j| id(dx * j, dy * j)).collect();
        s.travel.birth(token, edge, 1);
        let now = 19 + u32::from(i);
        assert_eq!(
            s.travel_request(
                (actor, 1),
                token,
                (edge, 0),
                None,
                Some((1, cells)),
                (1, 1, mobility::FARE_VERSION, mobility::FOOT, 100),
                rules::FEE * 16,
                now,
                now,
                MessageId::new([i; 32]),
                ActorId::new([9; 32])
            ),
            Some(1)
        );
    }
    assert_eq!(s.deadline, 24);
    let r = s.sample_mut(1).unwrap();
    assert!(r.activity.is_empty());
    r.first = Some((25, 1, [10; 32]));
    r.add((MessageId::new([11; 32]), 26, 5, 1, id(0, 1), 100));
    r.last = Some((28, 1, [12; 32]));
    let actor = ActorId::new([6; 32]);
    assert!(r.extra.insert(
        actor,
        28,
        (3, MessageId::new([13; 32]), (actor, 9), 6, 27, [14; 32])
    ));
    let (draw, terrain, source) = r.finish(world, 1, 29, 8).unwrap();
    assert_eq!(
        s.settle_with_terrain(draw, terrain, source, 29),
        64 * rules::FEE
    );
    assert_eq!(s.grid.revealed, 145);
    assert_eq!(s.round, 2);
    for n in 1..=4u8 {
        assert_eq!(s.receipts[&(ActorId::new([n; 32]), 1)].3.len(), 16);
    }
    if std::env::var_os("STDIFF_EXPORT").is_some() {
        let rows: Rows = s.plots.iter().map(|(&key, _)| (key, s.pack(key))).collect();
        let bytes = (
            world,
            &s.centers,
            seed,
            land,
            s.sample_at(0).unwrap(),
            s.atlas.journal(1).unwrap(),
            s.sample_at(1).unwrap(),
            rows,
            [s.wood, s.ore],
        )
            .encode();
        println!("Autonomous43 {}", sails_rs::hex::encode(bytes));
    }
}
