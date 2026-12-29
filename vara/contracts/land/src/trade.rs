// Single writer for the debit and the issue receipt. The issuer can reconstruct
// its own view after losing a reply, without a second mint or a second debit.
use crate::*;
use inventory::{Stock, move_stock};
use log::Log;
const CONTROL: [u8; 16] = 0x474d011010206865add2c68804000000u128.to_be_bytes();
const EDITION: [u8; 16] = 0x474d0110eef819ddda13110d01000000u128.to_be_bytes();
const MAX_HOLD: u32 = 120;
const HELD: u8 = 1;
const ISSUED: u8 = 2;
const RELEASED: u8 = 3;
type Terms = (ActorId, (u32, u32, u32), Stock, u64); // actor, catalog edition, input, lifetime cap
type Grant = (Terms, u64, u64, u32, u32); // reserved, issued, accepted, revoked
pub(crate) type Order = (u64, u64, u64, u32, u32, u8, u32); // issuer, resident, epoch, start, expiry, outcome, end
#[derive(Default, Encode)]
#[codec(crate=scale_codec)]
pub struct Book {
    pub(crate) last: BTreeMap<u64, u64>,
    serial: u64,
    grants: Log<Option<Grant>>,
    pub(crate) orders: Store<u64, (Key, Order)>,
}
impl State {
    pub(crate) fn last_order(&self, id: u64) -> u64 {
        self.assets.trade.last.get(&id).copied().unwrap_or_default()
    }
    pub(crate) fn open_order(&self, id: u64) -> bool {
        self.assets
            .trade
            .orders
            .get(&self.last_order(id))
            .is_some_and(|(_, o)| o.5 == HELD)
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
        let reserved = (1..=32).contains(&id) && (category, number, revision) == (10, id as u32, 1);
        if !reserved
            || self.lifecycle.phase(now) != 0
            || (!revoked
                && (actor == ActorId::zero() || category <= 9 || cost == [0; 2] || cap == 0))
        {
            return false;
        }
        // Issuer IDs select one of the 32 reserved slots.
        while book.grants.len() < id {
            book.grants.push(None);
        }
        *book.grants.get_mut(id).unwrap() = Some((terms, 0, 0, now, if revoked { now } else { 0 }));
        true
    }
    fn reserve(
        &mut self,
        key: Key,
        id: u64,
        token: u64,
        expected: (u64, u32),
        last: u64,
        until: u32,
        now: u32,
    ) -> u64 {
        if self.lifecycle.phase(now) != 0
            || !self.lifecycle.permits(4, now)
            || self.rules.at(now).id != expected.1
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
        if !inventory::debit(&mut a.inventory, token, &mut a.hand, &mut a.escrow, *cost) {
            return 0;
        }
        *held += 1;
        let serial = a.trade.serial.checked_add(1).unwrap();
        a.trade.serial = serial;
        assert!(
            a.trade
                .orders
                .insert(serial, (key, (id, token, expected.0, now, until, HELD, 0)))
                .is_none()
        );
        a.trade.last.insert(token, serial);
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
        let Some((key, (issuer, token, epoch, _, until, state, end))) =
            a.trade.orders.get_mut(&serial)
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
            if caller != *actor || wallet == ActorId::zero() || version == 0 {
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
            if *state != HELD || (!closed && key.0 != caller) {
                return 0;
            }
            inventory::refund(
                &mut a.escrow,
                a.inventory.get_mut(token).unwrap(),
                &mut a.hand,
                *cost,
            );
            *state = RELEASED;
        }
        *held -= 1;
        *end = now;
        *token
    }
}

pub struct Trade<'a>(pub(crate) &'a Land);
#[service]
impl Trade<'_> {
    #[export]
    pub async fn install_issuer(
        &mut self,
        id: u64,
        terms: (ActorId, (u32, u32, u32), [u64; 2], u64),
        revoked: bool,
        valid_before: u32,
    ) -> bool {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active()
            || !b.manifest.matches(manifest::ROOT, msg::source())
            || !b.manifest.matches(manifest::WORKSHOP, terms.0)
            || id != 1
            || terms.1 != (10, 1, 1)
            || terms.2 != [2, 0]
            || terms.3 != 2
            || exec::block_height() >= valid_before
        {
            return false;
        }
        if !revoked {
            let reply: Option<Option<([u8; 32], ActorId, u32, u32)>> =
                calls::ask(b.manifest.peers[manifest::CATALOG], EDITION, 2, terms.1).await;
            if !matches!(reply,Some(Some((_,a,1,_))) if b.manifest.matches(manifest::ROOT,a)) {
                return false;
            }
        }
        let now = exec::block_height();
        now < valid_before && self.0.state.borrow_mut().install(id, terms, revoked, now)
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
    pub async fn latest_order(&mut self, token: u64) -> u64 {
        require_zero_value();
        self.0
            .view(&[], token)
            .await
            .expect("inventory unavailable")
            .last
            .get(&token)
            .copied()
            .unwrap_or_default()
    }
    #[export]
    pub async fn trade_order(&mut self, serial: u64) -> Option<(u64, u64, u64, u32, u32, u8, u32)> {
        require_zero_value();
        if let Some(&(_, o)) = self.0.state.borrow().assets.trade.orders.get(&serial) {
            return Some(o);
        }
        let bytes = self
            .0
            .stored(&archive::trade(serial))
            .await
            .expect("trade unavailable")?;
        Some(
            <(Key, Order)>::decode(&mut bytes.as_slice())
                .expect("trade")
                .1,
        )
    }
    #[export]
    pub async fn reserve(
        &mut self,
        nonce: u128,
        id: u64,
        token: u64,
        expected: (u64, u32),
        last: u64,
        until: u32,
        scope: (u32, u32),
    ) -> u64 {
        require_zero_value();
        if scope != (0, 1) || until.saturating_sub(exec::block_height()) > MAX_HOLD {
            return 0;
        }
        let key = (msg::source(), nonce);
        let terms = (25, token, expected.0, expected.1, until, 0);
        if !self.0.fresh(key).await || !self.0.state.borrow().shards.available(1) {
            return 0;
        }
        let Some(req) = action::Request::begin(self.0, key, terms, (id, last)) else {
            return 0;
        };
        self.0.state.borrow_mut().shards.hold(key, 1, 0);
        let granted = req.check().await;
        let view = if granted {
            self.0.view(&[], token).await
        } else {
            None
        };
        let mut s = self.0.state.borrow_mut();
        if !req.take(&mut s) {
            return 0;
        }
        let serial = if let Some(view) = view {
            view.install(&mut s);
            s.reserve(key, id, token, expected, last, until, exec::block_height())
        } else {
            0
        };
        s.stage(&[], if serial > 0 { token } else { 0 });
        s.receipts.insert(
            key,
            (25, (serial != 0) as u8, 0, vec![serial], 0, 0, expected.1),
        );
        if serial == 0 {
            s.finish_action(&self.0.binding, key);
        }
        serial
    }
    #[export]
    pub async fn settle(&mut self, serial: u64, wallet: ActorId, version: u64) -> u64 {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active() || !b.manifest.matches(manifest::WORKSHOP, msg::source()) {
            return 0;
        }
        let Some((_, token, ..)) = self.trade_order(serial).await else {
            return 0;
        };
        let subject = (b.manifest.identity(), 1u32, 0u64, token);
        let control: Option<Option<(ActorId, u64, u64, u8)>> =
            calls::ask(b.manifest.peers[manifest::RESIDENT], CONTROL, 3, subject).await;
        if !matches!(control,Some(Some((who,v,_,mask))) if who==wallet && v==version && mask&8==0) {
            return 0;
        }
        // A repeated settle may cross eviction while checking control.
        if let Some((issuer, owner, _, _, _, ISSUED, _)) = self.trade_order(serial).await {
            return self
                .issuer(issuer)
                .filter(|g| g.0.0 == msg::source())
                .map_or(0, |_| owner);
        }
        self.close(serial, Some((wallet, version)))
    }
    #[export]
    pub async fn release(&mut self, serial: u64) -> bool {
        require_zero_value();
        let Some((_, owner, _, _, _, HELD, _)) = self.trade_order(serial).await else {
            return false;
        };
        let Some(view) = self.0.view(&[], owner).await else {
            return false;
        };
        {
            let mut s = self.0.state.borrow_mut();
            if !s.shards.available(1) {
                return false;
            }
            view.install(&mut s);
        }
        let token = self.close(serial, None);
        self.0.state.borrow_mut().stage(&[], token);
        token != 0
    }
}
impl Trade<'_> {
    fn close(&self, serial: u64, claim: Option<(ActorId, u64)>) -> u64 {
        let mut s = self.0.state.borrow_mut();
        let token = s.finish(msg::source(), serial, claim, exec::block_height());
        if token != 0 {
            let key = s.assets.trade.orders[&serial].0;
            let r = s.receipts.get_mut(&key).unwrap();
            if r.1 == 1 {
                r.1 = if claim.is_some() { 2 } else { 3 };
                s.finish_action(&self.0.binding, key);
            }
        }
        token
    }
}
#[test]
fn archived_trade_preserves_sequence_and_cannot_pay_twice() {
    let mut s = State::default();
    let actor = ActorId::new([9; 32]);
    let payer = ActorId::new([2; 32]);
    assert!(s.install(1, (actor, (10, 1, 1), [2, 0], 2), false, 1));
    s.assets.credit_harvest(1, 0, 4);
    for (id, status) in [(1u64, ISSUED), (2, RELEASED)] {
        let key = (payer, u128::from(id));
        if id == 2 {
            assert_eq!(s.reserve(key, 1, 1, (1, 1), 0, 12, 4), 0);
        }
        assert_eq!(s.reserve(key, 1, 1, (1, 1), id - 1, 12, id as u32 * 2), id);
        s.receipts.insert(key, (25, HELD, 0, vec![id], 0, 0, 1));
        s.check_trade_eviction(key, id);
        let claim = (status == ISSUED).then_some((payer, 1));
        assert_eq!(
            s.finish(actor, id, claim, if claim.is_some() { 3 } else { 12 }),
            1
        );
        s.receipts.get_mut(&key).unwrap().1 = status;
        s.check_trade_eviction(key, id);
        assert_eq!(s.last_order(1), id);
        assert!(!s.open_order(1));
        assert_eq!(s.finish(actor, id, claim, if id == 1 { 3 } else { 13 }), 0);
        assert_eq!(s.assets.inventory[&1], [2, 0]);
        assert_eq!(s.assets.escrow, [0, 0]);
        assert_eq!(s.assets.spent, [2, 0]);
    }
}

#[test]
fn no_duplicate_issue_after_lost_reply_or_revocation() {
    let mut s = State::default();
    let actor = ActorId::new([9; 32]);
    let payer = ActorId::new([2; 32]);
    let terms = (actor, (10, 1, 1), [2, 0], 2);
    assert!(s.install(1, terms, false, 1));
    s.assets.credit_harvest(1, 0, 4);
    assert_eq!(s.reserve((payer, 1), 1, 1, (1, 1), 0, 12, 2), 1);
    assert_eq!(s.reserve((payer, 2), 1, 1, (1, 1), 1, 12, 3), 0);
    assert_eq!(s.finish(payer, 1, Some((payer, 1)), 4), 0);
    for _ in 0..2 {
        assert_eq!(s.finish(actor, 1, Some((payer, 1)), 4), 1)
    }
    assert_eq!(s.assets.spent, [2, 0]);
    assert_eq!(s.reserve((payer, 3), 1, 1, (1, 1), 1, 13, 5), 2);
    assert!(s.install(1, terms, true, 6));
    assert!(!s.install(1, terms, false, 7));
    assert_eq!(s.finish(actor, 2, Some((payer, 1)), 8), 0);
    assert_eq!(s.finish(actor, 2, None, 8), 1);
    assert_eq!(s.finish(actor, 2, None, 8), 0);
    assert_eq!(s.assets.inventory[&1], [2, 0]);
    assert_eq!(s.assets.escrow, [0, 0]);
}
