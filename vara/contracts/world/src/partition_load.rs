// Offline generation workload. The map below substitutes for message delivery,
// never for an unsettled result. No simulated signature or account balances.
use super::*;
use std::time::Instant;

fn run(shape: &str, size: usize) {
    let mut s = Geography::create([31; 32]);
    let origins = match shape {
        "multi" => vec![0, 3, 8, 11],
        _ => vec![11],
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
        // Retire test-only bitmaps and closed inputs. History is measured separately.
        s.atlas.chunks.clear();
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
    for seq in 1..=100_000u64 {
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
        if [10_000, 100_000].contains(&seq) {
            assert_eq!(s.travel.position(1), Some((c, seq, now, Some(key))));
            assert!(s.funds.balanced());
            assert_eq!(s.funds.orders.len(), seq as usize);
            assert_eq!(s.receipts.len(), seq as usize);
            println!(
                "trips={seq} travel={} orders={} receipts={}",
                s.travel.encoded_size(),
                s.funds.encoded_size(),
                s.receipts.encoded_size()
            );
        }
    }
}
