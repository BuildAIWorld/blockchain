// Only this module changes a resident's location. The ledger never searches
// for a path. Each step consumes a signed direction and one immutable surface.
use crate::*;
use protocol::log::Log;
pub const MOVE: u8 = 23;
pub const MAX_STEPS: u16 = 256;
pub const FARE_VERSION: u16 = 1;
pub const FOOT: u8 = 1;
pub const BASE: u128 = 100_000_000;
pub const WEIGHTS: [u8; 9] = [10, 15, 30, 50, 30, 50, 80, 5, 15];
pub type Route = (u16, Vec<u8>);
pub type Origin = (u64, u64); // plot and position revision
pub type Quote = (u64, u32, u16, u8, u32); // controller epoch, rules, fare, mode, expiry
#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Trip {
    pub origin: Origin,
    pub end: Id,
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
    plot: Id,
    updated: u32,
    journeys: Log<Key>,
}
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Travel {
    residents: Log<Location>,
    pub fares: u128,
    #[cfg(feature = "social")]
    pub neighborhood: super::social::Districts,
}

impl Travel {
    pub fn birth(&mut self, token: u64, plot: Id, now: u32) {
        let id = self.residents.push(Location {
            plot,
            updated: now,
            journeys: Log::default(),
        });
        #[cfg(feature = "social")]
        self.neighborhood.place(token, None, plot);
        assert_eq!(id, token);
    }
    pub fn position(&self, token: u64) -> Option<(u64, u64, u32, Option<Key>)> {
        let loc = self.residents.get(token)?;
        let seq = loc.journeys.len();
        Some((loc.plot, seq, loc.updated, loc.journeys.get(seq).copied()))
    }
    pub fn arrive(&mut self, token: u64, key: Key, end: Id, fare: u128, now: u32) {
        let loc = self.residents.get_mut(token).expect("resident");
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

impl Matrix {
    pub fn entry_cost(&self, plot: Id) -> Option<u128> {
        let (surface, _) = self.visible_surface(plot)?;
        Some((BASE / 10) * u128::from(weight(surface)))
    }
    pub fn validate_route(&self, start: Id, (steps, packed): &Route) -> Option<(Id, u128)> {
        let n = usize::from(*steps);
        if !(1..=MAX_STEPS).contains(steps)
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
            fare = fare.checked_add(self.entry_cost(plot)?)?;
        }
        Some((plot, fare))
    }

    pub(crate) fn valid_journeys(&self) -> bool {
        if self.travel.residents.len() != self.people.records.len() as u64 {
            return false;
        }
        let mut total = 0u128;
        for (&token, (signer, birth, _)) in &self.people.records {
            let Some(loc) = self.travel.residents.get(token) else {
                return false;
            };
            let Some(control) = self.people.control.get(token) else {
                return false;
            };
            let mut epoch = 1u64;
            let mut wallet = *signer;
            let (mut from, mut time) = (birth.1, birth.2);
            for seq in 1..=loc.journeys.len() {
                let Some(key) = loc.journeys.get(seq) else {
                    return false;
                };
                let Some(order) = self.funds.orders.get(key) else {
                    return false;
                };
                let Some(t) = &order.trip else { return false };
                // Traverse each accepted handover at most once. Multiple
                // messages can execute at one height, so check the epoch too.
                let history = |version: u64| {
                    let i = usize::try_from(version.checked_sub(1)?).ok()?;
                    self.people.handovers.history.get(control.changes.get(i)?.0)
                };
                while epoch < t.epoch {
                    let Some(&(_, _, to, at, _)) = history(epoch) else {
                        return false;
                    };
                    if at > order.opened {
                        return false;
                    }
                    wallet = to;
                    epoch += 1;
                }
                let Some(receipt) = self.receipts.get(key) else {
                    return false;
                };
                let action = if order.terms.4.is_empty() {
                    MOVE
                } else {
                    frontier::COMBINED
                };
                if epoch != t.epoch
                    || wallet != key.0
                    || history(epoch).is_some_and(|transfer| transfer.3 < order.opened)
                    || order.terms.0 != self.rules.at(order.opened).id
                    || order.terms.1 <= order.opened
                    || receipt.0 != action
                    || receipt.2 != t.round
                    || receipt.4 != order.locked
                    || receipt.4.checked_add(receipt.5) != Some(order.attached)
                    || receipt.6 != order.terms.0
                    || order.terms.2 != token
                    || order.opened < time
                    || t.origin != (from, seq - 1)
                    || t.arrival_revision != seq
                    || t.tariff != FARE_VERSION
                    || t.mode != FOOT
                    || self.validate_route(from, &t.route) != Some((t.end, t.fare))
                    || order.locked < t.fare
                    || order.closed.is_none()
                {
                    return false;
                }
                let Some(next) = total.checked_add(t.fare) else {
                    return false;
                };
                total = next;
                from = t.end;
                time = order.opened;
            }
            if (from, time) != (loc.plot, loc.updated) {
                return false;
            }
        }
        total == self.travel.fares && total <= self.funds.locked
    }
}

pub struct WorldMobility<'a>(pub(crate) &'a Genesis);
#[service]
impl WorldMobility<'_> {
    #[export]
    pub fn travel_manifest(&self) -> (u16, u16, u8, u16, u128, [u8; 9]) {
        (
            protocol::TERRAIN_VERSION,
            FARE_VERSION,
            FOOT,
            MAX_STEPS,
            BASE,
            WEIGHTS,
        )
    }
    #[export]
    pub fn travel_totals(&self) -> (u128, u128) {
        (self.0.state.borrow().travel.fares, 0)
    }
    #[export]
    pub fn position(&self, token: u64) -> Option<(u64, u64, u32, Option<(ActorId, u128)>)> {
        self.0.state.borrow().travel.position(token)
    }
    #[export]
    pub fn quote_route(&self, start: u64, route: (u16, Vec<u8>)) -> Option<(u64, u128)> {
        self.0.state.borrow().validate_route(start, &route)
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
        (u64, u64),
        u64,
        (u16, Vec<u8>),
        (u64, u32, u16, u8, u32),
        u128,
        u32,
    )> {
        let s = self.0.state.borrow();
        let key = *s.travel.residents.get(token)?.journeys.get(seq)?;
        let order = s.funds.orders.get(&key)?;
        let t = order.trip.as_ref()?;
        Some((
            key,
            order.source,
            order.opened,
            t.origin,
            t.end,
            t.route.clone(),
            (t.epoch, order.terms.0, t.tariff, t.mode, order.terms.1),
            t.fare,
            t.round,
        ))
    }
    #[export(route = "Move")]
    pub fn move_resident(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (u64, u64),
        route: (u16, Vec<u8>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0
            .travel_command(nonce, token, origin, Some(route), None, quote, scope)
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
