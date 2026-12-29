use crate::*;

// A key is scoped to one ledger. Only the original attached value can be split.
// A successful Gear enqueue is final for retries. Delivery evidence lives in finalized events.
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Funds {
    pub orders: Store<Key, Order>,
    pub pending: u128,
    pub due: u128,
    pub sent: u128,
    pub refunded: u128,
    pub burn_locked: u128,
    pub received: u128,
}

pub(crate) type Terms = (
    u32,
    u32,
    TokenId,
    u128,
    Vec<CoordinateKey>,
    u32,
    u32,
    ActorId,
    Vec<u8>,
);

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Order {
    // Signed version, exclusive expiry, resident, unit, original targets,
    // ready/close boundaries, immutable project account, priority mask.
    pub terms: Terms,
    pub source: MessageId,
    pub opened: u32,
    pub attached: u128,
    pub closed: Option<(MessageId, u32)>,
    pub burn_locked: u128,
    pub payments: Vec<Payment>,
    pub trip: Option<TripData>,
}

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Payment {
    pub purpose: u8,
    pub recipient: ActorId,
    pub value: u128,
    pub attempts: u32,
    pub message: Option<(MessageId, u32)>,
}

pub const PROJECT: u8 = 1;
pub const REFUND: u8 = 2;
pub const DEPOSIT: [u8; 16] = 0x474d0110c4fc9bd6c38af7bc03000000u128.to_be_bytes();
pub fn dispatch(to: ActorId, value: u128) -> Option<MessageId> {
    msg::send_bytes_with_gas(to, [], 0, value).ok()
}
pub fn dispatch_for(treasury: ActorId, to: ActorId, value: u128) -> Option<MessageId> {
    if treasury != ActorId::zero() && to == treasury {
        msg::send_bytes_with_gas(to, DEPOSIT, 5_000_000_000, value).ok()
    } else {
        dispatch(to, value)
    }
}

impl Funds {
    pub fn open(&mut self, key: Key, source: MessageId, block: u32, attached: u128) {
        assert!(attached > 0 && !self.orders.contains_key(&key));
        self.received = self.received.checked_add(attached).expect("volume");
        self.pending += attached;
        self.orders.insert(
            key,
            Order {
                terms: Default::default(),
                source,
                opened: block,
                attached,
                closed: None,
                burn_locked: 0,
                payments: vec![],
                trip: None,
            },
        );
    }
    pub fn finish(
        &mut self,
        key: Key,
        receipt: &Receipt,
        project: ActorId,
        burns: rules::Burns,
        message: MessageId,
        now: u32,
    ) {
        let order = self.orders.get_mut(&key).expect("missing deposit");
        assert!(order.closed.is_none() && receipt.1 != 1);
        let (paid, refund) = (receipt.4, receipt.5);
        assert_eq!(paid.checked_add(refund), Some(order.attached));
        let settled = order.burn_locked;
        let rest = paid.checked_sub(settled).expect("settled fare");
        let (explore_bps, buy_bps, birth_bps, transfer_bps, travel_bps) = burns;
        let (burn_locked_total, share) = match receipt.0 {
            1 => rules::split(paid, explore_bps),
            23 => rules::split(paid, travel_bps),
            24 => {
                let (b1, s1) = rules::split(settled, travel_bps);
                let (b2, s2) = rules::split(rest, explore_bps);
                (b1 + b2, s1 + s2)
            }
            2 => {
                let (b1, s1) = rules::split(settled, travel_bps);
                let (b2, s2) = rules::split(rest, buy_bps);
                (b1 + b2, s1 + s2)
            }
            6 => rules::split(paid, birth_bps),
            7 => rules::split(paid, transfer_bps),
            _ => {
                assert_eq!(paid, 0);
                (0, 0)
            }
        };
        order.closed = Some((message, now));
        order.burn_locked = burn_locked_total;
        self.burn_locked = self.burn_locked - settled + burn_locked_total;
        self.pending -= order.attached - settled;
        for (purpose, recipient, value) in [(PROJECT, project, share), (REFUND, key.0, refund)] {
            if value > 0 {
                self.due += value;
                order.payments.push(Payment {
                    purpose,
                    recipient,
                    value,
                    attempts: 0,
                    message: None,
                });
            }
        }
    }
    pub fn attempt(
        &mut self,
        key: Key,
        index: u8,
        now: u32,
        send: impl FnOnce(ActorId, u128) -> Option<MessageId>,
    ) -> bool {
        let Some(p) = self
            .orders
            .get_mut(&key)
            .and_then(|o| o.payments.get_mut(index as usize))
        else {
            return false;
        };
        if p.message.is_some() {
            return false;
        }
        p.attempts = p.attempts.saturating_add(1);
        let Some(id) = send(p.recipient, p.value) else {
            return false;
        };
        p.message = Some((id, now));
        self.due -= p.value;
        if p.purpose == PROJECT {
            self.sent += p.value
        } else {
            self.refunded += p.value
        }
        true
    }
    pub fn balanced(&self) -> bool {
        [
            self.pending,
            self.due,
            self.sent,
            self.refunded,
            self.burn_locked,
        ]
        .into_iter()
        .try_fold(0u128, u128::checked_add)
            == Some(self.received)
    }
}
impl State {
    pub fn disburse_to(&mut self, key: Key, treasury: ActorId) {
        let project = self.funds.orders[&key].terms.7;
        let version = self.receipts[&key].6;
        let burns = self
            .rules
            .get(version)
            .unwrap_or_else(|| self.rules.at(exec::block_height()))
            .burns();
        let now = exec::block_height();
        self.funds
            .finish(key, &self.receipts[&key], project, burns, msg::id(), now);
        for i in 0..self.funds.orders[&key].payments.len() {
            self.funds
                .attempt(key, i as u8, now, |to, v| dispatch_for(treasury, to, v));
        }
    }
    pub fn disburse(&mut self, key: Key) {
        self.disburse_to(key, ActorId::zero());
    }
}
pub type Key = (ActorId, u128);
pub type Receipt = (u8, u8, u32, Vec<u64>, u128, u128, u32);
pub struct Settlement<'a>(pub &'a Owner);
#[service]
impl Settlement<'_> {
    #[export]
    pub fn order_terms(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(u32, u32, u64, u128, Vec<Point>, u32, u32, ActorId, Vec<u8>)> {
        self.0
            .state
            .borrow()
            .funds
            .orders
            .get(&(who, nonce))
            .map(|o| {
                let (a, b, c, d, plots, e, f, g, h) = &o.terms;
                (
                    *a,
                    *b,
                    *c,
                    *d,
                    plots.iter().copied().map(to_point).collect(),
                    *e,
                    *f,
                    *g,
                    h.clone(),
                )
            })
    }
    #[export]
    pub fn money(&self) -> (u128, u128, u128, u128, u128, u128, u128) {
        let s = self.0.state.borrow();
        let f = &s.funds;
        // (received, pending, due, sent, refunded, burn_locked, chain_burned)
        (
            f.received,
            f.pending,
            f.due,
            f.sent,
            f.refunded,
            f.burn_locked,
            0,
        )
    }
    #[export]
    pub fn order(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(
        MessageId,
        u32,
        u128,
        Option<(MessageId, u32)>,
        u128,
        Vec<(u8, ActorId, u128, u32, Option<(MessageId, u32)>)>,
    )> {
        let s = self.0.state.borrow();
        let o = s.funds.orders.get(&(who, nonce))?;
        Some((
            o.source,
            o.opened,
            o.attached,
            o.closed,
            o.burn_locked,
            o.payments
                .iter()
                .map(|p| (p.purpose, p.recipient, p.value, p.attempts, p.message))
                .collect(),
        ))
    }
    #[export]
    pub fn retry_payment(&mut self, who: ActorId, nonce: u128, index: u8) -> bool {
        require_zero_value();
        if !self.0.binding.active() {
            return false;
        }
        let treasury = self.0.binding.manifest.peers[manifest::TREASURY];
        let mut s = self.0.state.borrow_mut();
        s.lifecycle.archive.is_none()
            && s.funds
                .attempt((who, nonce), index, exec::block_height(), |to, v| {
                    dispatch_for(treasury, to, v)
                })
    }
    #[export]
    pub fn rule_status(&self) -> (rules::RuleRecord, Option<u32>) {
        let s = self.0.state.borrow();
        let now = exec::block_height();
        (s.rules.at(now).record(), s.rules.pending(now))
    }
    #[export]
    pub fn rule_by_version(&self, id: u32) -> Option<rules::RuleRecord> {
        self.0
            .state
            .borrow()
            .rules
            .get(id)
            .map(rules::Version::record)
    }
    #[export]
    pub fn schedule_rules(
        &mut self,
        proposal: [u8; 32],
        parent: u32,
        start: u32,
        prices: rules::Prices,
        burns: rules::Burns,
        windows: rules::Windows,
    ) -> bool {
        require_zero_value();
        if !self.0.binding.active() {
            return false;
        }
        let world = self.0.binding.manifest.identity();
        self.0.state.borrow_mut().schedule_rules(
            world,
            msg::source(),
            exec::block_height(),
            proposal,
            parent,
            start,
            prices,
            burns,
            windows,
        )
    }
    #[export]
    pub fn receipt(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(u8, u8, u32, (Vec<Point>, Vec<u64>), u128, u128, u32)> {
        let s = self.0.state.borrow();
        let (action, status, at, refs, paid, refund, version) = s.receipts.get(&(who, nonce))?;
        let targets = if matches!(*action, 1..=4 | 6 | 24) {
            (refs.iter().copied().map(to_point).collect(), vec![])
        } else {
            (vec![], refs.clone())
        };
        Some((*action, *status, *at, targets, *paid, *refund, *version))
    }
}
