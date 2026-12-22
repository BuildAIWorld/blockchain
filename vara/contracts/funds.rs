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
    pub locked: u128,
    pub received: u128,
}

pub(crate) type Terms = (u32, u32, TokenId, u128, Vec<Id>, u32, u32, ActorId, u8);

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
    pub locked: u128,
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
pub fn dispatch(to: ActorId, value: u128) -> Option<MessageId> {
    msg::send_bytes_with_gas(to, [], 0, value).ok()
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
                locked: 0,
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
        message: MessageId,
        now: u32,
    ) {
        let order = self.orders.get_mut(&key).expect("missing deposit");
        assert!(order.closed.is_none() && receipt.1 != 1);
        let (paid, refund) = (receipt.4, receipt.5);
        assert_eq!(paid.checked_add(refund), Some(order.attached));
        let share = match receipt.0 {
            1 | 23 | 24 => 0,
            2 => (paid - order.locked) / 2, // only the land price is shared
            6 | 7 => paid / 2,
            _ => {
                assert_eq!(paid, 0);
                0
            }
        };
        order.closed = Some((message, now));
        // A combined order has already settled its journey leg irreversibly.
        let settled = order.locked;
        order.locked = paid - share;
        self.locked += order.locked.checked_sub(settled).expect("settled fare");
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
            self.locked,
        ]
        .into_iter()
        .try_fold(0u128, u128::checked_add)
            == Some(self.received)
    }
}
impl State {
    pub fn disburse(&mut self, key: Key) {
        let project = self.funds.orders[&key].terms.7;
        let now = exec::block_height();
        self.funds
            .finish(key, &self.receipts[&key], project, msg::id(), now);
        for i in 0..self.funds.orders[&key].payments.len() {
            self.funds.attempt(key, i as u8, now, dispatch);
        }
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
    ) -> Option<(u32, u32, u64, u128, Vec<u64>, u32, u32, ActorId, u8)> {
        self.0
            .state
            .borrow()
            .funds
            .orders
            .get(&(who, nonce))
            .map(|o| o.terms.clone())
    }
    #[export]
    pub fn money(&self) -> (u128, u128, u128, u128, u128, u128, u128) {
        let s = self.0.state.borrow();
        let f = &s.funds;
        (
            f.received, f.pending, f.due, f.sent, f.refunded, f.locked, 0,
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
            o.locked,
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
        let mut s = self.0.state.borrow_mut();
        s.lifecycle.archive.is_none()
            && s.funds
                .attempt((who, nonce), index, exec::block_height(), dispatch)
    }
    #[export]
    pub fn receipt(&self, who: ActorId, nonce: u128) -> Option<Receipt> {
        self.0.state.borrow().receipts.get(&(who, nonce)).cloned()
    }
}
