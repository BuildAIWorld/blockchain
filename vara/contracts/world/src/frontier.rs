// One user message, two settlement legs. Never call another program between
// checking the origin and taking the arrival snapshot for the competition.
use crate::*;
use mobility::{FARE_VERSION, FOOT, MOVE, Origin, Quote, Route, Trip};

pub const COMBINED: u8 = 24;
const EXPLORE: u8 = 1;
const REGISTERED: u8 = 1;
const ARRIVED: u8 = 2;
const ARRIVED_ONLY: u8 = 3;

impl Geography {
    // Validate the signed set, regardless of click order. Visiting vertices
    // never selects a route, changes location or grants title.
    fn connected_survey(&self, at: CoordinateKey, ids: &[CoordinateKey]) -> bool {
        if ids.is_empty() || ids.len() > MAX_SURVEY || !self.plots.contains_key(&at) {
            return false;
        }
        let mut reached = vec![at];
        for (i, &id) in ids.iter().enumerate() {
            if !self.grid.active(id) || self.plots.contains_key(&id) || ids[..i].contains(&id) {
                return false;
            }
        }
        let mut i = 0;
        while i < reached.len() {
            for next in neighbors(reached[i]) {
                if ids.contains(&next) && !reached.contains(&next) {
                    reached.push(next);
                }
            }
            i += 1;
        }
        reached.len() == ids.len() + 1
    }

    fn register_at(
        &mut self,
        token: u64,
        key: Key,
        at: CoordinateKey,
        round: u32,
        ids: &[CoordinateKey],
        now: u32,
    ) -> bool {
        let (personal, entries, players, ..) = self.survey_capacity(now).4;
        if round == 0
            || self.atlas.rounds.len() >= 4
            || !self.regions.pending.is_empty()
            || round == u32::MAX
            || !self.lifecycle.permits(EXPLORE, now)
            || round != self.round
            || (self.deadline != 0 && now >= self.deadline)
            || ids.len() > personal as usize
            || self.pending.len() >= players as usize
            || self.pending.contains_key(&token)
            || self.pending.values().map(Vec::len).sum::<usize>() + ids.len() > entries as usize
            || !self.connected_survey(at, ids)
        {
            return false;
        }
        if self.pending.is_empty() {
            if !self.open_round(now) {
                return false;
            }
        } else if self.round_version != self.rules.at(now).id {
            return false;
        }
        self.pending.insert(token, ids.to_vec());
        self.registrations.insert(token, key);
        true
    }

    // None means reject before mutation and return the entire attachment.
    pub(crate) fn travel_request(
        &mut self,
        key: Key,
        token: u64,
        origin: Origin,
        route: Option<Route>,
        request: Option<(u32, Vec<CoordinateKey>)>,
        quote: Quote,
        value: u128,
        now: u32,
        opened: u32,
        message: MessageId,
        project: ActorId,
    ) -> Option<u8> {
        let action = match (&route, &request) {
            (Some(_), Some(_)) => COMBINED,
            (Some(_), None) => MOVE,
            (None, Some(_)) => EXPLORE,
            _ => return None,
        };
        let (epoch, rules, tariff, mode, expiry) = quote;
        let (start, revision, _, _) = self.travel.position(token)?;
        if opened > now
            || (start, revision) != origin
            || key.1 == 0
            || self.receipts.contains_key(&key)
            || now >= expiry
            || tariff != FARE_VERSION
            || mode != FOOT
            || rules != self.rules.at(now).id
            || !self
                .lifecycle
                .permits(if route.is_some() { MOVE } else { EXPLORE }, now)
        {
            return None;
        }
        let terms = self.rules.at(now);
        let (end, fare) = if let Some(path) = &route {
            self.validate_route_with(start, path, terms.travel, opened)?
        } else {
            (start, 0)
        };
        let moving = route.is_some();
        let arrival_revision = revision.checked_add(u64::from(moving))?;
        let (round, ids) = request.unwrap_or_default();
        if ids.len() > MAX_SURVEY || (action != MOVE && ids.is_empty()) {
            return None;
        }
        let deposit = terms.explore.checked_mul(ids.len() as u128)?;
        if fare.checked_add(deposit)? != value {
            return None;
        }
        if moving {
            self.travel.arrive(token, key, end, fare, now);
            if action == MOVE {
                self.movement_event((message, now, token, arrival_revision, end, fare));
            }
            self.travel.neighborhood.place(token, Some(start), end);
        }
        // A rejected registration preserves the arrival. Settlement never moves a resident.
        let accepted = action != MOVE && self.register_at(token, key, end, round, &ids, now);
        let result = if accepted {
            REGISTERED
        } else if action == MOVE {
            ARRIVED
        } else if moving {
            ARRIVED_ONLY
        } else {
            0
        };
        let status = if accepted {
            1
        } else if action == MOVE {
            2
        } else {
            0
        };
        self.receipts.insert(
            key,
            (
                action,
                status,
                round,
                if accepted { ids.clone() } else { vec![] },
                fare,
                if accepted { 0 } else { deposit },
                rules,
            ),
        );
        self.funds.open_trip(
            key,
            message,
            now,
            value,
            (
                rules,
                expiry,
                token,
                if action == MOVE { 0 } else { terms.explore },
                ids,
                if accepted { self.deadline } else { now },
                if accepted {
                    self.deadline + terms.window
                } else {
                    now
                },
                project,
                vec![0],
            ),
            Trip {
                origin,
                end,
                route: route.unwrap_or_default(),
                epoch,
                fare,
                round,
                arrival_revision,
                tariff,
                mode,
            },
        );
        Some(result)
    }
}

impl World {
    pub(crate) async fn travel_command(
        &self,
        nonce: u128,
        token: u64,
        origin: (Point, u64),
        route: Option<Route>,
        request: Option<(u32, Vec<Point>)>,
        quote: Quote,
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        let value = msg::value();
        let key = (msg::source(), nonce);
        let action = match (&route, &request) {
            (Some(_), Some(_)) => COMBINED,
            (Some(_), _) => MOVE,
            _ => EXPLORE,
        };
        if value == 0
            || scope != (0, 1)
            || route.as_ref().is_some_and(|r| {
                r.0 > limits::HARD.4 || r.1.len() > usize::from(limits::HARD.4).div_ceil(4)
            })
            || request.as_ref().is_some_and(|r| r.1.len() > MAX_SURVEY)
        {
            return CommandReply::new(0).with_value(value);
        }
        let origin = (to_key(origin.0), origin.1);
        let request = request
            .map(|(round, plots)| (round, plots.into_iter().map(to_key).collect::<Vec<_>>()));
        if origin.0 == CoordinateKey::MAX
            || request
                .as_ref()
                .is_some_and(|r| r.1.contains(&CoordinateKey::MAX))
        {
            return CommandReply::new(0).with_value(value);
        }
        if !self.fresh(key).await {
            return CommandReply::new(0).with_value(value);
        }
        let terms = (action, token, quote.0, quote.1, quote.4, value);
        let Some(req) = action::Request::begin(self, key, terms, (origin, &route, &request, quote))
        else {
            return CommandReply::new(0).with_value(value);
        };
        self.state.borrow_mut().archive.checking += value;
        let allowed = req.check().await;
        let mut keys = partitions::path(origin.0, route.as_ref());
        if let Some((_, ids)) = &request {
            partitions::halo(&mut keys, ids);
        }
        let rows = if allowed { self.load(keys).await } else { None };
        let row = if rows.is_some() {
            self.location(token).await
        } else {
            None
        };
        let mut s = self.state.borrow_mut();
        if !req.take(&mut s) {
            return CommandReply::new(0);
        }
        let first = s.pending.is_empty();
        let project = self.binding.manifest.treasury();
        let status = row
            .is_some()
            .then(|| {
                s.install_position(token, row.unwrap());
                s.restore(rows.unwrap());
                s.travel_request(
                    key,
                    token,
                    origin,
                    route,
                    request,
                    quote,
                    value,
                    exec::block_height(),
                    req.opened,
                    req.source,
                    project,
                )
            })
            .flatten();
        s.release_read();
        let Some(status) = status else {
            req.reject(&mut s, project);
            s.finish_action(&self.binding, key);
            s.send_position(token);
            return CommandReply::new(0);
        };
        if status == REGISTERED {
            if first {
                rounds::schedule(s.round, s.round_rules().window);
            }
        } else {
            s.disburse_to(key, self.binding.manifest.peers[manifest::TREASURY]);
            s.finish_action(&self.binding, key);
            s.send_position(token);
        }
        CommandReply::new(status)
    }
}

pub struct WorldExploration<'a>(pub(crate) &'a World);
#[service]
impl WorldExploration<'_> {
    #[export]
    pub fn survey_limits(&self) -> (u16, u8, u8, u8) {
        let (personal, entries, players, ..) = self
            .0
            .state
            .borrow()
            .survey_capacity(exec::block_height())
            .4;
        (3, personal, entries, players)
    }

    #[export]
    pub fn usage(
        &self,
    ) -> (
        limits::Limits,
        capacity::Record,
        Option<capacity::Record>,
        capacity::Record,
        u8,
        u8,
    ) {
        let s = self.0.state.borrow();
        let now = exec::block_height();
        let current = s.capacity_at(now);
        (
            limits::HARD,
            current,
            s.capacities.get(current.0 as usize).copied(),
            s.survey_capacity(now),
            s.pending.len() as u8,
            s.pending.values().map(Vec::len).sum::<usize>() as u8,
        )
    }

    #[export]
    pub fn version(&self, id: u32) -> Option<capacity::Record> {
        self.0
            .state
            .borrow()
            .capacities
            .get(id.checked_sub(1)? as usize)
            .copied()
    }

    #[export]
    pub fn update_limits(
        &mut self,
        decision: [u8; 32],
        parent: u32,
        start: u32,
        values: limits::Limits,
    ) -> bool {
        require_zero_value();
        self.0.binding.active()
            && self.0.state.borrow_mut().schedule_capacity(
                msg::source(),
                exec::block_height(),
                decision,
                parent,
                start,
                values,
            )
    }
    #[export]
    pub async fn register(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (Point, u64),
        request: (u32, Vec<Point>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0
            .travel_command(nonce, token, origin, None, Some(request), quote, scope)
            .await
    }
    #[export]
    pub async fn move_and_register(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (Point, u64),
        route: (u16, Vec<u8>),
        request: (u32, Vec<Point>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0
            .travel_command(
                nonce,
                token,
                origin,
                Some(route),
                Some(request),
                quote,
                scope,
            )
            .await
    }
    #[export]
    pub fn exploration(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(
        u64,
        u64,
        Point,
        u64,
        Option<u64>,
        u32,
        u8,
        u128,
        u128,
        Vec<(Point, u8, u128)>,
    )> {
        let s = self.0.state.borrow();
        let key = (who, nonce);
        let order = s.funds.orders.get(&key)?;
        let t = order.trip.as_ref()?;
        let r = s.receipts.get(&key)?;
        if r.0 == MOVE {
            return None;
        }
        let results = order
            .terms
            .4
            .iter()
            .map(|&plot| {
                // 0 refused, 1 pending, 2 won, 3 expired, 4 lost.
                let result = if r.1 == 2 && !r.3.contains(&plot) {
                    4
                } else {
                    r.1
                };
                (
                    to_point(plot),
                    result,
                    if result == 2 { order.terms.3 } else { 0 },
                )
            })
            .collect();
        Some((
            order.terms.2,
            t.epoch,
            to_point(t.end),
            t.arrival_revision,
            (r.0 == COMBINED).then_some(t.arrival_revision),
            t.round,
            r.1,
            t.fare,
            r.5,
            results,
        ))
    }
}

impl funds::Funds {
    // Only the exploration prepayment can ever be refunded after arrival.
    pub(crate) fn open_trip(
        &mut self,
        key: Key,
        source: MessageId,
        now: u32,
        value: u128,
        terms: funds::Terms,
        trip: mobility::Trip,
    ) {
        self.open(key, source, now, value);
        self.pending -= trip.fare;
        self.burn_locked += trip.fare;
        let order = self.orders.get_mut(&key).unwrap();
        order.burn_locked = trip.fare;
        order.terms = terms;
        order.trip = Some(trip);
    }
}

#[test]
fn a_floating_or_diagonal_survey_never_seeds_a_new_frontier() {
    let mut s = Geography::unopened(&[(0, 0)]);
    s.generate([9; 32]);
    s.round = 1;
    let edge = id(1, 1);
    assert!(!s.connected_survey(edge, &[id(2, 2)]));
    assert!(!s.connected_survey(edge, &[id(99, 98), id(99, 99)]));
    assert!(!s.connected_survey(edge, &[id(2, 1), id(3, 2)]));
    assert!(s.connected_survey(edge, &[id(2, 2), id(2, 1)]));
    assert_eq!(s.grid.revealed, 9);
}
