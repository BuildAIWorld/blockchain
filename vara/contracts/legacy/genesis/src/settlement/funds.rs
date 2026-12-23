use crate::*;

// A key is scoped to one ledger. Only the original attached value can be split.
// A successful Gear enqueue is final for retries. Delivery evidence lives in finalized events.
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Funds {
    pub orders: BTreeMap<Key, Order>,
    pub pending: u128,
    pub due: u128,
    pub sent: u128,
    pub refunded: u128,
    pub locked: u128,
    pub received: u128,
}

type Terms = (u32, u32, TokenId, u128, Vec<Id>, u32, u32, ActorId, u8);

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
    #[cfg_attr(feature = "rehearsal", codec(skip))]
    pub trip: Option<mobility::Trip>,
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
    // Only the exploration prepayment can ever be refunded after arrival.
    pub(crate) fn open_trip(
        &mut self,
        key: Key,
        source: MessageId,
        now: u32,
        value: u128,
        terms: Terms,
        trip: mobility::Trip,
    ) {
        self.open(key, source, now, value);
        self.pending -= trip.fare;
        self.locked += trip.fare;
        let order = self.orders.get_mut(&key).unwrap();
        order.locked = trip.fare;
        order.terms = terms;
        order.trip = Some(trip);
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
            1 | mobility::MOVE | frontier::COMBINED => 0,
            2 | 6 | 7 => paid / 2,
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
impl Matrix {
    pub fn account_value(
        &mut self,
        key: Key,
        source: MessageId,
        value: u128,
        project: ActorId,
        quoted: u32,
        valid_before: u32,
        token: TokenId,
        mask: u8,
    ) {
        if value == 0 {
            return;
        }
        let now = exec::block_height();
        let r = self.rules.at(now);
        let receipt = &self.receipts[&key];
        let (unit, ready, end) = match (receipt.0, receipt.1) {
            (1, 1) => (r.explore, self.deadline, self.deadline + r.window),
            (2, 2) => (r.buy, now, now),
            (6, 2) => (r.birth, now, now),
            (7, 1) => (r.transfer, self.people.handovers.ready[&token], now + r.ttl),
            _ => (0, 0, 0),
        };
        self.funds.open(key, source, now, value);
        self.funds.orders.get_mut(&key).unwrap().terms = (
            quoted,
            valid_before,
            token,
            unit,
            receipt.3.clone(),
            ready,
            end,
            project,
            mask,
        );
        if self.receipts[&key].1 != 1 {
            self.disburse(key);
        }
    }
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
