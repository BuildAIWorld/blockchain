// Only this module changes a resident's location. The ledger never searches
// for a path. Each step consumes a signed direction and one immutable surface.
use crate::log::Log;
use crate::*;
pub const MOVE: u8 = 23;
pub const FARE_VERSION: u16 = 1;
pub const FOOT: u8 = 1;
#[cfg(test)]
pub const BASE: u128 = 100_000_000;
pub const WEIGHTS: [u8; 9] = [10, 15, 30, 50, 30, 50, 80, 5, 15];
pub type Route = (u16, Vec<u8>);
pub type Origin = (CoordinateKey, u64); // plot and position revision
pub type Quote = (u64, u32, u16, u8, u32); // controller epoch, rules, fare, mode, expiry
#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Trip {
    pub origin: Origin,
    pub end: CoordinateKey,
    pub route: Route,
    pub epoch: u64,
    pub fare: u128,
    pub round: u32, // requested round, 0 for standalone travel
    pub arrival_revision: u64,
    pub tariff: u16,
    pub mode: u8,
}
#[derive(Encode)]
#[codec(crate = scale_codec)]
struct Location {
    plot: CoordinateKey,
    updated: u32,
    journeys: Log<Key>,
}
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Travel {
    residents: Store<u64, Location>,
    pub appearance: Store<u64, (String, u32, u8)>,
    pub fares: u128,
    pub neighborhood: super::social::Districts,
}

impl Travel {
    pub fn birth(&mut self, token: u64, plot: CoordinateKey, now: u32) {
        let old = self.residents.insert(
            token,
            Location {
                plot,
                updated: now,
                journeys: Log::default(),
            },
        );
        self.neighborhood.place(token, None, plot);
        assert!(old.is_none());
    }
    pub fn position(&self, token: u64) -> Option<(u64, u64, u32, Option<Key>)> {
        let loc = self.residents.get(&token)?;
        let seq = loc.journeys.len();
        Some((loc.plot, seq, loc.updated, loc.journeys.get(seq).copied()))
    }
    pub fn arrive(&mut self, token: u64, key: Key, end: CoordinateKey, fare: u128, now: u32) {
        let loc = self.residents.get_mut(&token).expect("resident");
        loc.plot = end;
        loc.updated = now;
        loc.journeys.push(key);
        self.fares = self.fares.checked_add(fare).expect("fare volume");
    }
}
// v1 only uses the natural survey. A sale, a harvest, or a weather change
// cannot alter a signed fare. Transport and engineered crossings need new versions.
fn weight(s: terrain::Surface) -> u8 {
    let w = WEIGHTS;
    if s.water != 0 {
        return match s.water {
            1 if s.height < -100 => w[6],
            1 => w[5],
            _ => w[4],
        };
    }
    let land = match s.relief {
        81.. => w[3],
        41.. => w[2],
        13.. => w[1],
        _ if s.height >= 1000 => w[1],
        _ => w[0],
    };
    land + if s.shore {
        w[8]
    } else if s.forest >= 250 {
        w[7]
    } else {
        0
    }
}

impl Geography {
    pub fn entry_cost_with(&self, plot: CoordinateKey, base: u128) -> Option<u128> {
        let surface = self.plots.get(&plot)?.surface;
        Some((base / 10) * u128::from(weight(surface)))
    }
    #[cfg(test)]
    pub fn entry_cost(&self, plot: CoordinateKey) -> Option<u128> {
        self.entry_cost_with(plot, self.rules.at(0).travel)
    }
    pub fn validate_route_with(
        &self,
        start: CoordinateKey,
        (steps, packed): &Route,
        base: u128,
        opened: u32,
    ) -> Option<(CoordinateKey, u128)> {
        let n = usize::from(*steps);
        if !(1..=self.capacity_at(opened).4.4).contains(steps)
            || packed.len() != n.div_ceil(4)
            || (n % 4 != 0 && packed.last()? >> (2 * (n % 4)) != 0)
            || !self.plots.contains_key(&start)
        {
            return None;
        }
        let mut plot = start;
        let mut fare = 0u128;
        for i in 0..n {
            let dir = (packed[i / 4] >> (2 * (i % 4))) & 3;
            plot = neighbors(plot).nth(dir as usize)?;
            fare = fare.checked_add(self.entry_cost_with(plot, base)?)?;
        }
        Some((plot, fare))
    }
    #[cfg(test)]
    pub fn validate_route(
        &self,
        start: CoordinateKey,
        route: &Route,
    ) -> Option<(CoordinateKey, u128)> {
        self.validate_route_with(start, route, self.rules.at(0).travel, 0)
    }
}
pub struct WorldMobility<'a>(pub(crate) &'a World);
#[service]
impl WorldMobility<'_> {
    #[export]
    pub fn travel_manifest(&self) -> (u16, u16, u8, u16, u128, [u8; 9]) {
        let now = exec::block_height();
        let s = self.0.state.borrow();
        (
            6,
            FARE_VERSION,
            FOOT,
            s.capacity_at(now).4.4,
            s.rules.at(now).travel,
            WEIGHTS,
        )
    }
    #[export]
    pub fn travel_totals(&self) -> (u128, u128) {
        (self.0.state.borrow().travel.fares, 0)
    }
    #[export]
    pub fn position(&self, token: u64) -> Option<(Point, u64, u32, Option<(ActorId, u128)>)> {
        self.0
            .state
            .borrow()
            .travel
            .position(token)
            .map(|(k, a, b, c)| (to_point(k), a, b, c))
    }
    #[export]
    pub async fn quote_route(
        &mut self,
        start: Point,
        route: (u16, Vec<u8>),
    ) -> Option<(Point, u128)> {
        let start = to_key(start);
        if start == CoordinateKey::MAX || route.0 > limits::HARD.4 {
            return None;
        }
        let rows = self.0.load(partitions::path(start, Some(&route))).await?;
        let mut s = self.0.state.borrow_mut();
        s.restore(rows);
        let now = exec::block_height();
        let result = s.validate_route_with(start, &route, s.rules.at(now).travel, now);
        s.release_read();
        result.map(|(k, fare)| (to_point(k), fare))
    }
    #[export]
    pub fn journey(
        &self,
        token: u64,
        seq: u64,
    ) -> Option<(
        (ActorId, u128),
        MessageId,
        u32,
        (Point, u64),
        Point,
        (u16, Vec<u8>),
        (u64, u32, u16, u8, u32),
        u128,
        u32,
    )> {
        let s = self.0.state.borrow();
        let key = *s.travel.residents.get(&token)?.journeys.get(seq)?;
        if let Some(j) = s.visits.journeys.get(&(token, seq)) {
            return Some((
                j.0,
                j.1,
                j.2,
                (to_point(j.3.0), j.3.1),
                to_point(j.4),
                j.5.clone(),
                j.6,
                j.7,
                j.8,
            ));
        }
        let order = s.funds.orders.get(&key)?;
        let t = order.trip.as_ref()?;
        Some((
            key,
            order.source,
            order.opened,
            (to_point(t.origin.0), t.origin.1),
            to_point(t.end),
            t.route.clone(),
            (t.epoch, order.terms.0, t.tariff, t.mode, order.terms.1),
            t.fare,
            t.round,
        ))
    }
    #[export]
    pub async fn visit(
        &mut self,
        source: MessageId,
        key: (ActorId, u128),
        token: u64,
        origin: (u64, u64),
        route: (u16, Vec<u8>),
        quote: (u64, u32, u16, u8, u32),
        ids: Vec<u64>,
        fare: u128,
        opened: u32,
    ) -> (bool, u64, u64, u32) {
        require_zero_value();
        let b = &self.0.binding;
        assert!(b.active() && b.manifest.matches(manifest::LAND, msg::source()));
        let rows = self
            .0
            .load(partitions::path(origin.0, Some(&route)))
            .await
            .expect("region unavailable");
        let mut s = self.0.state.borrow_mut();
        s.restore(rows);
        let result = s.visit(
            (source, key, token, origin, route, quote, ids, fare, opened),
            exec::block_height(),
        );
        s.release_read();
        result
    }
    #[export(route = "Move")]
    pub async fn move_resident(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (Point, u64),
        route: (u16, Vec<u8>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0
            .travel_command(nonce, token, origin, Some(route), None, quote, scope)
            .await
    }
}

#[cfg(test)]
#[test]
fn tariff_v1_thresholds_and_single_cover() {
    let flat = terrain::Surface {
        corners: [0; 4],
        height: 999,
        relief: 12,
        water: 0,
        shore: false,
        forest: 249,
        vein: 0,
    };
    for (height, relief, expected) in [
        (999, 12, 10),
        (1000, 12, 15),
        (999, 13, 15),
        (999, 40, 15),
        (999, 41, 30),
        (999, 80, 30),
        (999, 81, 50),
    ] {
        let ground = terrain::Surface {
            height,
            relief,
            ..flat
        };
        assert_eq!(weight(ground), expected);
        assert_eq!(
            weight(terrain::Surface {
                forest: 250,
                ..ground
            }),
            expected + 5
        );
        assert_eq!(
            weight(terrain::Surface {
                forest: 250,
                shore: true,
                ..ground
            }),
            expected + 15
        );
    }
    for (water, height, expected) in [(1, -101, 80), (1, -100, 50), (2, 1500, 30), (3, 1500, 30)] {
        assert_eq!(
            weight(terrain::Surface {
                water,
                height,
                relief: 81,
                forest: 250,
                shore: true,
                ..flat
            }),
            expected
        );
    }
}
