// A Land request is bound to the original signed Gear message. Even a negative
// response is durable: a late duplicate cannot move after Land has refunded.
use crate::*;
use mobility::{FARE_VERSION, FOOT, MOVE, Origin, Quote, Route};

pub type Request = (
    MessageId,
    Key,
    u64,
    Origin,
    Route,
    Quote,
    Vec<CoordinateKey>,
    u128,
    u32,
);
pub type Outcome = (bool, CoordinateKey, u64, u32);
pub type History = (
    Key,
    MessageId,
    u32,
    Origin,
    CoordinateKey,
    Route,
    Quote,
    u128,
    u32,
);
#[derive(Default)]
pub struct Visits {
    pub results: Store<Key, (Outcome, Option<(u64, u64)>)>,
    pub journeys: Store<Key, History>,
}

// Separate tables share the order index implementation in Wasm. Both
// conversions are injective and never leave the hot ledger.
pub(crate) fn source_key(id: MessageId) -> Key {
    (ActorId::new(id.into()), 0)
}
pub(crate) fn trip_key((token, seq): (u64, u64)) -> Key {
    (ActorId::zero(), (u128::from(token) << 64) | u128::from(seq))
}
impl Geography {
    pub fn visit(
        &mut self,
        (source, key, token, origin, route, quote, ids, fare, opened): Request,
        now: u32,
    ) -> Outcome {
        if let Some(&(outcome, _)) = self.visits.results.get(&source_key(source)) {
            return outcome;
        }
        let mut result = (false, 0, 0, now);
        let (start, rev) = origin;
        let valid = self
            .travel
            .position(token)
            .is_some_and(|p| (p.0, p.1) == origin)
            && quote.4 > now
            && quote.1 == self.rules.at(now).id
            && quote.2 == FARE_VERSION
            && quote.3 == FOOT
            && opened <= now
            && (1..=self.capacity_at(opened).4.3 as usize).contains(&ids.len())
            && ids.iter().enumerate().all(|(i, p)| !ids[..i].contains(p))
            && rev < u64::MAX;
        if valid && route.0 == 0 && route.1.is_empty() && fare == 0 && ids == [start] {
            result = (true, start, rev, now);
        } else if valid
            && self.lifecycle.permits(MOVE, now)
            && let Some((end, price)) =
                self.validate_route_with(start, &route, self.rules.at(now).travel, opened)
            && fare == price
            && ids.contains(&end)
        {
            let mut at = start;
            let mut remaining = ids;
            remaining.retain(|v| *v != at);
            for i in 0..route.0 as usize {
                let dir = (route.1[i / 4] >> (2 * (i % 4))) & 3;
                at = neighbors(at).nth(dir as usize).unwrap();
                remaining.retain(|v| *v != at);
            }
            if remaining.is_empty() {
                self.travel.arrive(token, key, end, fare, now);
                self.travel.neighborhood.place(token, Some(start), end);
                self.visits.journeys.insert(
                    trip_key((token, rev + 1)),
                    (key, source, now, origin, end, route, quote, fare, 0),
                );
                self.movement_event((source, now, token, rev + 1, end, fare));
                result = (true, end, rev + 1, now);
            }
        }
        let journey = (result.0 && result.2 != rev).then_some((token, result.2));
        self.visits
            .results
            .insert(source_key(source), (result, journey));
        result
    }
}

#[test]
fn all_targets_must_be_visited_and_replies_are_stable() {
    let mut s = Geography::create([1; 32]);
    let start = s.centers[0];
    s.travel.birth(1, start, 1);
    let path = (3, vec![1 | (3 << 2) | (0 << 4)]);
    let (end, fare) = s.validate_route(start, &path).unwrap();
    let job = |n, targets, fee| {
        (
            MessageId::new([n; 32]),
            (ActorId::new([1; 32]), n as u128),
            1,
            (start, 0),
            path.clone(),
            (1, 1, 1, 1, 50),
            targets,
            fee,
            1,
        )
    };
    assert!(!s.visit(job(1, vec![start - 1, end], fare), 2).0);
    assert!(!s.visit(job(2, vec![end], fare - 1), 2).0);
    let order = job(3, vec![end, start, start + 1], fare);
    let first = s.visit(order.clone(), 3);
    assert_eq!(first, (true, end, 1, 3));
    assert_eq!(s.visit(order, 90), first);
    assert!(!s.visit(job(4, vec![end], fare), 4).0);
    assert_eq!(s.travel.fares, fare);
}

#[test]
fn twelve_targets_across_256_steps_use_original_capacity() {
    let mut s = Geography::create([1; 32]);
    let plot = s.plots[&s.centers[0]].clone();
    let cell = |x| id(x, -128);
    for x in -128..=128 {
        s.plots.insert(cell(x), plot.clone());
    }
    let start = cell(-128);
    s.travel.birth(1, start, 1);
    s.capacities.push((2, 1, 10, [7; 32], (15, 40, 8, 4, 128)));
    let path = (256, vec![0x55; 64]);
    let (end, fare) = s.validate_route(start, &path).unwrap();
    let order = |n, opened, count| {
        (
            MessageId::new([n; 32]),
            (ActorId::new([1; 32]), n as u128),
            1,
            (start, 0),
            path.clone(),
            (1, 1, 1, 1, 50),
            (0..count).map(|i| cell(128 - i * 20)).collect(),
            fare,
            opened,
        )
    };
    assert!(!s.visit(order(1, 10, 4), 11).0);
    assert!(!s.visit(order(2, 9, 13), 11).0);
    let first = s.visit(order(3, 9, 12), 11);
    assert_eq!(first, (true, end, 1, 11));
    assert_eq!(s.visit(order(3, 9, 12), 100), first);
    assert_eq!(s.travel.fares, fare);
}

#[test]
fn full_purchase_and_travel_limits_are_checked_at_the_same_height() {
    let mut s = Geography::create([1; 32]);
    let plot = s.plots[&s.centers[0]].clone();
    let cell = |x| id(512 + x, 0);
    for x in 0..=1024 {
        s.plots.insert(cell(x), plot.clone());
    }
    let start = cell(0);
    s.travel.birth(1, start, 1);
    s.capacities.push((2, 1, 10, [7; 32], limits::HARD));
    s.capacities.push((3, 11, 20, [8; 32], capacity::INITIAL.4));
    // 1536 east-west pairs, then one eastbound step per target.
    let mut packed = vec![0x11; 768];
    packed.extend([0x55; 256]);
    let path = (4096, packed);
    let base = s.rules.at(10).travel;
    let mut over = path.clone();
    over.0 += 1;
    over.1.push(0);
    assert!(s.validate_route_with(start, &over, base, 10).is_none());
    let mut short = vec![0x11; 64];
    short.push(1);
    let extra = (257, short);
    assert!(s.validate_route_with(start, &extra, base, 9).is_none());
    assert!(s.validate_route_with(start, &extra, base, 10).is_some());
    let (end, fare) = s.validate_route_with(start, &path, base, 10).unwrap();
    assert_eq!(end, cell(1024));
    let order = |n, opened, count| {
        (
            MessageId::new([n; 32]),
            (ActorId::new([1; 32]), n as u128),
            1,
            (start, 0),
            path.clone(),
            (1, 1, 1, 1, 50),
            (0..count).map(|i| cell(1024 - i)).collect(),
            fare,
            opened,
        )
    };
    assert!(!s.visit(order(1, 10, 1025), 20).0);
    assert!(!s.visit(order(2, 20, 1024), 20).0);
    assert_eq!(s.visit(order(3, 19, 1024), 20), (true, end, 1, 20));
    assert!(s.visit(order(3, 19, 1024), 90).0);
    assert_eq!(s.travel.fares, fare);
}

#[test]
fn zero_step_purchase_does_not_create_a_journey() {
    let mut s = Geography::create([1; 32]);
    let start = s.centers[0];
    s.travel.birth(1, start, 1);
    assert!(s.open_round(2));
    let req = (
        MessageId::new([1; 32]),
        (ActorId::new([1; 32]), 7),
        1,
        (start, 0),
        (0, vec![]),
        (1, 1, 1, 1, 50),
        vec![start],
        0,
        2,
    );
    assert!(s.visit(req.clone(), 3).0);
    assert!(s.visit(req, 4).0);
    assert!(s.sample_at(1).unwrap().activity.is_empty());
}
