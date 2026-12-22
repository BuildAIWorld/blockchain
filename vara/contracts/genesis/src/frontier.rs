// One user message, two settlement legs. Never call another program between
// checking the origin and taking the arrival snapshot for the competition.
use super::*;
use mobility::{FARE_VERSION, FOOT, MOVE, Origin, Quote, Route, Trip};

pub const COMBINED: u8 = 24;
const EXPLORE: u8 = 1;
const REGISTERED: u8 = 1;
const ARRIVED: u8 = 2;
const ARRIVED_ONLY: u8 = 3;

impl Matrix {
    // Validate the signed set, regardless of click order. Visiting vertices
    // never selects a route, changes location or grants title.
    fn connected_survey(&self, at: Id, ids: &[Id]) -> bool {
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
        nonce: u128,
        at: Id,
        round: u32,
        ids: &[Id],
        now: u32,
    ) -> bool {
        if round == u32::MAX
            || !self.lifecycle.permits(EXPLORE, now)
            || round != self.round
            || (self.deadline != 0 && now >= self.deadline)
            || self.pending.len() >= MAX_PLAYERS
            || self.pending.contains_key(&token)
            || self.pending.values().map(Vec::len).sum::<usize>() + ids.len() > ROUND_REQUESTS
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
        self.registrations.insert(token, nonce);
        true
    }

    // None means reject before mutation and return the entire attachment.
    pub(super) fn travel_request(
        &mut self,
        key: Key,
        token: u64,
        origin: Origin,
        route: Option<Route>,
        request: Option<(u32, Vec<Id>)>,
        quote: Quote,
        value: u128,
        now: u32,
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
        if (start, revision) != origin
            || key.1 == 0
            || self.receipts.contains_key(&key)
            || now >= expiry
            || tariff != FARE_VERSION
            || mode != FOOT
            || !self.authorized(
                key.0,
                (protocol::RESIDENT, token),
                (epoch, rules),
                if route.is_some() { MOVE } else { EXPLORE },
                now,
            )
        {
            return None;
        }
        let (end, fare) = if let Some(path) = &route {
            self.validate_route(start, path)?
        } else {
            (start, 0)
        };
        let moving = route.is_some();
        let arrival_revision = revision.checked_add(u64::from(moving))?;
        let (round, ids) = request.unwrap_or_default();
        if ids.len() > MAX_SURVEY || (action != MOVE && ids.is_empty()) {
            return None;
        }
        let terms = self.rules.at(now);
        let deposit = terms.explore.checked_mul(ids.len() as u128)?;
        if fare.checked_add(deposit)? != value {
            return None;
        }
        if moving {
            self.travel.arrive(token, key, end, fare, now);
            #[cfg(feature = "social")]
            self.travel.neighborhood.place(token, Some(start), end);
        }
        // A rejected registration preserves the arrival. Settlement never moves a resident.
        let accepted = action != MOVE && self.register_at(token, key.1, end, round, &ids, now);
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
                0,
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

impl Genesis {
    pub(super) fn travel_command(
        &self,
        nonce: u128,
        token: u64,
        origin: Origin,
        route: Option<Route>,
        request: Option<(u32, Vec<Id>)>,
        quote: Quote,
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        let value = msg::value();
        if !self.binding.active(scope) {
            return CommandReply::new(0).with_value(value);
        }
        let mut s = self.state.borrow_mut();
        let first = s.pending.is_empty();
        let key = (msg::source(), nonce);
        let Some(status) = s.travel_request(
            key,
            token,
            origin,
            route,
            request,
            quote,
            value,
            exec::block_height(),
            msg::id(),
            self.developer,
        ) else {
            return CommandReply::new(0).with_value(value);
        };
        if status == REGISTERED {
            if first {
                schedule("Settle", s.round, 22_000_000_000, s.round_rules().window);
            }
        } else {
            s.disburse(key);
        }
        CommandReply::new(status)
    }
}

pub struct WorldExploration<'a>(pub(super) &'a Genesis);
#[service]
impl WorldExploration<'_> {
    #[export]
    pub fn survey_limits(&self) -> (u16, u8, u8, u8) {
        (2, MAX_SURVEY as u8, ROUND_REQUESTS as u8, MAX_PLAYERS as u8)
    }
    #[export]
    pub fn register(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (u64, u64),
        request: (u32, Vec<u64>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0
            .travel_command(nonce, token, origin, None, Some(request), quote, scope)
    }
    #[export]
    pub fn move_and_register(
        &mut self,
        nonce: u128,
        token: u64,
        origin: (u64, u64),
        route: (u16, Vec<u8>),
        request: (u32, Vec<u64>),
        quote: (u64, u32, u16, u8, u32),
        scope: (u32, u32),
    ) -> CommandReply<u8> {
        self.0.travel_command(
            nonce,
            token,
            origin,
            Some(route),
            Some(request),
            quote,
            scope,
        )
    }
    #[export]
    pub fn exploration(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(
        u64,
        u64,
        u64,
        u64,
        Option<u64>,
        u32,
        u8,
        u128,
        u128,
        Vec<(u64, u8, u128)>,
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
                (plot, result, if result == 2 { order.terms.3 } else { 0 })
            })
            .collect();
        Some((
            order.terms.2,
            t.epoch,
            t.end,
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
