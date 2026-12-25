// A Land request is bound to the original signed Gear message. Even a negative
// response is durable: a late duplicate cannot move after Land has refunded.
use crate::*;
use mobility::{FARE_VERSION, FOOT, MOVE, Origin, Quote, Route};

pub type Request = (MessageId, Key, u64, Origin, Route, Quote, Vec<Id>, u128);
pub type Outcome = (bool, Id, u64, u32);
pub type History = (Key, MessageId, u32, Origin, Id, Route, Quote, u128, u32);
#[derive(Default)]
pub struct Visits {
    results: Store<MessageId, Outcome>,
    pub journeys: Store<(u64, u64), History>,
}

impl Geography {
    pub fn visit(
        &mut self,
        (source, key, token, origin, route, quote, ids, fare): Request,
        now: u32,
    ) -> Outcome {
        if let Some(&outcome) = self.visits.results.get(&source) {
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
            && (1..=4).contains(&ids.len())
            && ids.iter().enumerate().all(|(i, p)| !ids[..i].contains(p))
            && rev < u64::MAX;
        if valid && route.0 == 0 && route.1.is_empty() && fare == 0 && ids == [start] {
            result = (true, start, rev, now);
        } else if valid
            && self.lifecycle.permits(MOVE, now)
            && let Some((end, price)) =
                self.validate_route_with(start, &route, self.rules.at(now).travel)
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
                    (token, rev + 1),
                    (key, source, now, origin, end, route, quote, fare, 0),
                );
                self.movement_event((source, now, token, rev + 1, end, fare));
                result = (true, end, rev + 1, now);
            }
        }
        self.visits.results.insert(source, result);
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
