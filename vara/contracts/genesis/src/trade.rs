// Single writer for the debit and the issue receipt. The issuer can reconstruct
// its own view after losing a reply, without a second mint or a second debit.
use super::*;
use assets::{Stock, move_stock};
use identity::Log;

// The ledger accepts grants only from its registered root. The lifecycle-only
// rehearsal excludes this code for the instrumented Wasm budget.
const ENABLED: bool = !cfg!(feature = "rehearsal") || cfg!(feature = "workshop");
const MAX_HOLD: u32 = 120;
const HELD: u8 = 1;
const ISSUED: u8 = 2;
const RELEASED: u8 = 3;
type Terms = (ActorId, (u32, u32, u32), Stock, u64); // actor, catalog edition, input, lifetime cap
type Grant = (Terms, u64, u64, u32, u32); // reserved, issued, accepted, revoked
type Order = (u64, u64, u64, u32, u32, u8, u32); // issuer, resident, epoch, start, expiry, outcome, end
#[derive(Default, Encode)]
#[codec(crate=scale_codec)]
pub struct Book {
    grants: Log<Option<Grant>>,
    orders: Log<Order>,
}
impl Matrix {
    fn last_order(&self, id: u64) -> u64 {
        self.people.control.get(id).map_or(0, |c| c.last_order)
    }
    pub(super) fn open_order(&self, id: u64) -> bool {
        self.assets
            .trade
            .orders
            .get(self.last_order(id))
            .is_some_and(|o| o.5 == HELD)
    }
    fn install(&mut self, id: u64, terms: Terms, revoked: bool, now: u32) -> bool {
        let book = &mut self.assets.trade;
        if let Some(g) = book.grants.get_mut(id).and_then(Option::as_mut) {
            if terms != g.0 || self.lifecycle.archive.is_some() {
                return false;
            }
            if revoked && g.4 == 0 {
                g.4 = now;
            }
            return revoked == (g.4 != 0);
        }
        let (actor, (category, number, revision), cost, cap) = terms;
        let reserved = !cfg!(feature = "rehearsal")
            && (1..=32).contains(&id)
            && (category, number, revision) == (10, id as u32, 1);
        if (!reserved && id.checked_sub(1) != Some(book.grants.len()))
            || self.lifecycle.phase(now) != 0
            || (!revoked
                && (actor == ActorId::zero()
                    || category <= catalog::LAST_RESERVED
                    || cost == [0; 2]
                    || cap == 0
                    || self.catalog.edition((category, number), revision).is_none()))
        {
            return false;
        }
        // At most 32 slots, or exactly one sequential rehearsal append.
        while book.grants.len() < id {
            book.grants.push(None);
        }
        *book.grants.get_mut(id).unwrap() = Some((terms, 0, 0, now, if revoked { now } else { 0 }));
        true
    }
    fn reserve(
        &mut self,
        who: ActorId,
        id: u64,
        token: u64,
        expected: (u64, u32),
        last: u64,
        until: u32,
        now: u32,
    ) -> u64 {
        if self.lifecycle.phase(now) != 0
            || !self.authorized(who, (protocol::RESIDENT, token), expected, 4, now)
            || self.last_order(token) != last
            || self.open_order(token)
            || until <= now
            || until - now > MAX_HOLD
        {
            return 0;
        }
        let a = &mut self.assets;
        let Some(((_, _, cost, cap), held, issued, _, revoked)) =
            a.trade.grants.get_mut(id).and_then(Option::as_mut)
        else {
            return 0;
        };
        if *revoked != 0 || *held >= *cap - *issued {
            return 0;
        }
        let Some(stock) = self.inventory.get_mut(&token) else {
            return 0;
        };
        if !move_stock(stock, &mut a.escrow, *cost) {
            return 0;
        }
        for i in 0..2 {
            a.hand[i] -= cost[i];
        }
        *held += 1;
        let serial = a
            .trade
            .orders
            .push((id, token, expected.0, now, until, HELD, 0));
        self.people.control.get_mut(token).unwrap().last_order = serial;
        serial
    }
    fn finish(
        &mut self,
        caller: ActorId,
        serial: u64,
        claim: Option<(ActorId, u64)>,
        now: u32,
    ) -> u64 {
        let a = &mut self.assets;
        let Some((issuer, token, epoch, _, until, state, end)) = a.trade.orders.get_mut(serial)
        else {
            return 0;
        };
        let ((actor, _, cost, _), held, issued, _, revoked) = a
            .trade
            .grants
            .get_mut(*issuer)
            .and_then(Option::as_mut)
            .unwrap();
        let closed = now >= *until || *revoked != 0;
        if let Some((wallet, version)) = claim {
            if caller != *actor
                || !self.people.playable(wallet, *token, now)
                || self.people.version(*token) != version
            {
                return 0;
            }
            if *state == ISSUED {
                return *token;
            }
            if closed || version != *epoch || *state != HELD {
                return 0;
            }
            assert!(move_stock(&mut a.escrow, &mut a.spent, *cost));
            *issued += 1;
            *state = ISSUED;
        } else {
            if *state != HELD || (!closed && self.people.token(caller) != *token) {
                return 0;
            }
            assert!(move_stock(
                &mut a.escrow,
                self.inventory.get_mut(token).unwrap(),
                *cost
            ));
            for i in 0..2 {
                a.hand[i] += cost[i];
            }
            *state = RELEASED;
        }
        *held -= 1;
        *end = now;
        *token
    }
}

pub struct Trade<'a>(pub(super) &'a Genesis);
#[service]
impl Trade<'_> {
    #[export]
    pub fn install_issuer(
        &mut self,
        id: u64,
        terms: (ActorId, (u32, u32, u32), [u64; 2], u64),
        revoked: bool,
        valid_before: u32,
    ) -> bool {
        require_zero_value();
        ENABLED
            && exec::block_height() < valid_before
            && self.0.binding.active(binding::SCOPE)
            && msg::source() == self.0.binding.status().0
            && self
                .0
                .state
                .borrow_mut()
                .install(id, terms, revoked, exec::block_height())
    }
    #[export]
    pub fn issuer(
        &self,
        id: u64,
    ) -> Option<(
        (ActorId, (u32, u32, u32), [u64; 2], u64),
        u64,
        u64,
        u32,
        u32,
    )> {
        // Lifecycle-only builds cannot create or import trade records.
        if !ENABLED {
            return None;
        }
        self.0
            .state
            .borrow()
            .assets
            .trade
            .grants
            .get(id)
            .copied()
            .flatten()
    }
    #[export]
    pub fn latest_order(&self, token: u64) -> u64 {
        if !ENABLED {
            return 0;
        }
        self.0.state.borrow().last_order(token)
    }
    #[export]
    pub fn trade_order(&self, serial: u64) -> Option<(u64, u64, u64, u32, u32, u8, u32)> {
        if !ENABLED {
            return None;
        }
        self.0
            .state
            .borrow()
            .assets
            .trade
            .orders
            .get(serial)
            .copied()
    }
    #[export]
    pub fn reserve(
        &mut self,
        id: u64,
        token: u64,
        expected: (u64, u32),
        last: u64,
        until: u32,
        scope: (u32, u32),
    ) -> u64 {
        require_zero_value();
        if !ENABLED || !self.0.binding.active(scope) {
            return 0;
        }
        self.0.state.borrow_mut().reserve(
            msg::source(),
            id,
            token,
            expected,
            last,
            until,
            exec::block_height(),
        )
    }
    #[export]
    pub fn settle(&mut self, serial: u64, wallet: ActorId, version: u64) -> u64 {
        require_zero_value();
        if !ENABLED {
            return 0;
        }
        self.0.state.borrow_mut().finish(
            msg::source(),
            serial,
            Some((wallet, version)),
            exec::block_height(),
        )
    }
    #[export]
    pub fn release(&mut self, serial: u64) -> bool {
        require_zero_value();
        if !ENABLED {
            return false;
        }
        self.0
            .state
            .borrow_mut()
            .finish(msg::source(), serial, None, exec::block_height())
            != 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use transfers::{ACCEPT, OFFER, Result};
    const A: ActorId = ActorId::new([1; 32]);
    const B: ActorId = ActorId::new([2; 32]);
    const SHOP: ActorId = ActorId::new([3; 32]);
    const NEW: ActorId = ActorId::new([4; 32]);
    const TERMS: Terms = (SHOP, (10, 1, 1), [2, 1], 1);
    const WORLD: ([u8; 32], ActorId) = ([3; 32], B);
    const E: (u64, u32) = (1, RULE_VERSION);
    fn base() -> Matrix {
        let (mut m, _) = asset_tests::base();
        assert!(!m.install(1, TERMS, false, 1));
        m.catalog.test_tool(B);
        assert!(!m.install(2, TERMS, false, 1));
        assert!(!m.install(1, (SHOP, (1, 1, 0), [1, 1], 1), false, 1));
        assert!(m.install(1, TERMS, false, 2));
        m
    }

    #[cfg(not(feature = "rehearsal"))]
    #[test]
    fn unbound_issuers_cannot_hold_later_approvals_hostage() {
        let (mut m, _) = asset_tests::base();
        assert!(m.catalog.authorize(10, 0, B));
        let last = (SHOP, (10, 32, 1), [2, 1], 1);
        assert!(!m.install(32, last, false, 1));
        assert!(m.catalog.bootstrap(B, 32, [3; 32], 1));
        assert!(m.install(32, last, false, 2));
        assert_eq!(m.reserve(A, 1, 1, E, 0, 8, 3), 0);
        assert_eq!(m.reserve(A, 32, 1, E, 0, 8, 3), 1);
        assert!(m.catalog.bootstrap(B, 1, [2; 32], 4));
        assert!(m.install(1, (NEW, TERMS.1, TERMS.2, TERMS.3), false, 4));
        assert!(m.install(32, last, false, 5));
        assert_eq!(m.finish(NEW, 1, Some((A, 1)), 6), 0);
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 6), 1);
        assert_eq!(m.reserve(A, 32, 1, E, 1, 9, 7), 0);
        assert_eq!(m.inventory[&1], [3, 1]);
    }

    #[test]
    fn reservation_limits_and_exact_expiry() {
        let mut m = base();
        assert_eq!(m.reserve(A, 1, 1, E, 0, 5, 5), 0);
        assert_eq!(m.reserve(A, 1, 1, E, 0, 126, 5), 0);
        assert_eq!(m.reserve(B, 1, 1, E, 0, 125, 5), 0);
        assert_eq!(m.reserve(A, 1, 1, (2, RULE_VERSION), 0, 125, 5), 0);
        assert_eq!(m.reserve(A, 1, 1, (1, RULE_VERSION + 1), 0, 125, 5), 0);
        assert_eq!(m.reserve(A, 1, 1, E, 0, 125, 5), 1);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 125, 5), 0);
        assert_eq!(m.conflicts(1), 16);
        assert!(m.checkpoint(WORLD).is_none());
        assert_eq!(m.finish(B, 1, None, 124), 0);
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 125), 0);
        assert_eq!(m.finish(B, 1, None, 125), 1);
        assert_eq!(m.finish(A, 1, None, 126), 0);
        assert_eq!(m.reserve(A, 1, 1, E, 0, 150, 126), 0);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 150, 126), 2);
        assert_eq!(m.finish(A, 2, None, 127), 1);
        assert_eq!(m.finish(SHOP, 2, Some((A, 1)), 128), 0);
        assert_eq!(m.inventory[&1], [5, 2]);
        assert_eq!(m.assets.escrow, [0, 0]);
        assert!(m.checkpoint(WORLD).is_some());
    }
    #[test]
    fn pausing_new_work_never_traps_stock() {
        let mut m = base();
        m.lifecycle.emergency = B;
        assert_eq!(m.reserve(A, 1, 1, E, 0, 50, 5), 1);
        assert!(m.lifecycle.pause(B, 6, 3, 10, "test".into()));
        assert_eq!(m.finish(A, 1, None, 7), 1);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 50, 8), 0);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 50, 16), 2);
        m.lifecycle.governance = NEW;
        assert!(m.lifecycle.announce(NEW, 17, SHOP, [6; 32], [7; 32]));
        assert_eq!(m.finish(SHOP, 2, Some((A, 1)), 30), 1);
        assert!(m.checkpoint(WORLD).is_some());
    }

    #[test]
    fn revoked_is_terminal_even_when_messages_reorder() {
        let mut m = base();
        assert_eq!(m.reserve(A, 1, 1, E, 0, 100, 6), 1);
        assert!(!m.install(1, (B, TERMS.1, TERMS.2, 1), true, 7));
        assert!(m.install(1, TERMS, true, 7));
        assert!(m.install(1, TERMS, true, 8));
        assert!(!m.install(1, TERMS, false, 9));
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 9), 0);
        assert_eq!(m.finish(B, 1, None, 9), 1);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 100, 10), 0);
        assert_eq!(
            m.assets.trade.grants.get(1).and_then(Option::as_ref),
            Some(&(TERMS, 0, 0, 2, 7))
        );
        assert!(m.install(2, TERMS, true, 10));
        assert!(!m.install(2, TERMS, false, 11));
        assert!(m.checkpoint(WORLD).is_some());
    }
    #[test]
    fn retries_after_rotation_require_current_controller_and_keep_serial() {
        let mut m = base();
        let msg = MessageId::zero();
        assert_eq!(m.reserve(A, 1, 1, E, 0, 100, 6), 1);
        assert_eq!(
            m.handover_request((A, 1), OFFER, 1, NEW, 0, 7, msg, IDENTITY_FEE),
            Result::Rejected
        );
        for (actor, wallet, epoch) in [(B, A, 1), (SHOP, B, 1), (SHOP, A, 2)] {
            assert_eq!(m.finish(actor, 1, Some((wallet, epoch)), 8), 0);
        }
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 9), 1);
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 10), 1);
        assert_eq!(m.reserve(A, 1, 1, E, 1, 100, 11), 0);
        assert_eq!(m.finish(A, 1, None, 11), 0);
        assert_eq!(
            m.handover_request((A, 2), OFFER, 1, NEW, 0, 12, msg, IDENTITY_FEE),
            Result::Held(1)
        );
        assert_eq!(
            m.handover_request((NEW, 3), ACCEPT, 1, NEW, 1, 13, msg, 0),
            Result::Paid
        );
        assert!(m.install(1, TERMS, true, 14));
        assert_eq!(m.finish(SHOP, 1, Some((A, 1)), 101), 0);
        assert_eq!(m.finish(SHOP, 1, Some((NEW, 1)), 101), 0);
        assert_eq!(m.finish(SHOP, 1, Some((NEW, 2)), 101), 1);
        assert_eq!(
            m.assets.trade.grants.get(1).and_then(Option::as_ref),
            Some(&(TERMS, 0, 1, 2, 14))
        );
        assert_eq!(m.inventory[&1], [3, 1]);
        assert!(m.checkpoint(WORLD).is_some());
    }
}
