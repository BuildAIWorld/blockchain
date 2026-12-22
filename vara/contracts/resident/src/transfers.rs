use crate::*;

// One active offer per NFT. Each acceptance names the particular offer, even
// when the same pair of wallets makes a second offer for the same token.
pub const TTL: u32 = 600;
pub const OFFER: u8 = 7;
pub const ACCEPT: u8 = 8;
pub const CANCEL: u8 = 9;
pub const DECLINE: u8 = 10;
pub type Offer = (TokenId, ActorId, ActorId, u64, u32);
pub type Transfer = (TokenId, ActorId, ActorId, u32, MessageId);
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Handovers {
    next: u64,
    pub ready: Store<TokenId, u32>,
    deposits: Store<TokenId, Key>,
    offers: Store<TokenId, Offer>,
    incoming: BTreeMap<(ActorId, u32, TokenId), ()>,
    pub history: log::Log<Transfer>,
}
impl Handovers {
    pub fn active(&self, id: TokenId, now: u32) -> Option<Offer> {
        self.offers.get(&id).copied().filter(|o| now < o.4)
    }
    pub fn deposit(&self, token: TokenId) -> Option<Key> {
        self.deposits.get(&token).copied()
    }
    pub fn drained(&self) -> bool {
        self.ready.is_empty()
            && self.offers.is_empty()
            && self.deposits.is_empty()
            && self.incoming.is_empty()
    }
    fn clear(&mut self, id: TokenId) {
        if let Some(o) = self.offers.remove(&id) {
            self.ready.remove(&id);
            self.incoming.remove(&(o.2, o.4, id));
        }
    }
    pub fn inbox(&self, wallet: ActorId, now: u32) -> Vec<Offer> {
        self.incoming
            .range((wallet, now, u64::MAX)..=(wallet, u32::MAX, u64::MAX))
            .take(8)
            .filter_map(|((_, _, id), _)| self.active(*id, now))
            .collect()
    }
}
impl profile::Residents {
    pub fn token(&self, who: ActorId) -> TokenId {
        self.tokens.get(&who).copied().unwrap_or_default()
    }
    pub fn holder(&self, id: TokenId) -> ActorId {
        self.serials.get(&id).copied().unwrap_or_default()
    }
    pub fn playable(&self, wallet: ActorId, token: TokenId, now: u32) -> bool {
        token != 0 && self.token(wallet) == token && self.handovers.active(token, now).is_none()
    }
}
#[derive(Debug, PartialEq)]
pub enum Result {
    Rejected,
    Held(u64),
    Paid,
    Refund(ActorId),
}
impl State {
    pub(crate) fn veto_offer(&mut self, id: TokenId) -> ActorId {
        self.people.handovers.clear(id);
        self.release(id, false)
    }
    fn release(&mut self, id: TokenId, accepted: bool) -> ActorId {
        let key = self
            .people
            .handovers
            .deposits
            .remove(&id)
            .expect("offer deposit");
        let receipt = self.receipts.get_mut(&key).expect("offer receipt");
        let fee = self.rules.get(receipt.6).expect("deposit version").transfer;
        if accepted {
            receipt.1 = 2;
            receipt.4 = fee;
        } else {
            receipt.1 = 3;
            receipt.5 = fee;
        }
        key.0
    }
    pub fn expire_offer(&mut self, id: TokenId, ticket: Option<u64>, now: u32) -> Option<ActorId> {
        let h = &mut self.people.handovers;
        let o = h.offers.get(&id)?;
        if now < o.4 || ticket.is_some_and(|number| number != o.3) {
            return None;
        }
        h.clear(id);
        Some(self.release(id, false))
    }
    pub fn handover_request(
        &mut self,
        key: Key,
        action: u8,
        id: TokenId,
        target: ActorId,
        ticket: u64,
        now: u32,
        msg_id: MessageId,
        value: u128,
    ) -> Result {
        let rules = self.rules.at(now);
        let required = if action == OFFER { rules.transfer } else { 0 };
        let ok = value == required && self.transfer(key.0, action, id, target, ticket, now, msg_id);
        let state = if !ok {
            0
        } else if action == OFFER {
            1
        } else {
            2
        };
        self.receipts.insert(
            key,
            (
                action,
                state,
                0,
                vec![],
                0,
                if ok { 0 } else { value },
                rules.id,
            ),
        );
        if !ok {
            return Result::Rejected;
        }
        if action == OFFER {
            let h = &mut self.people.handovers;
            assert!(h.deposits.insert(id, key).is_none());
            Result::Held(h.next)
        } else if action == ACCEPT {
            self.release(id, true);
            Result::Paid
        } else {
            Result::Refund(self.release(id, false))
        }
    }
    fn transfer(
        &mut self,
        caller: ActorId,
        action: u8,
        id: TokenId,
        target: ActorId,
        ticket: u64,
        now: u32,
        msg_id: MessageId,
    ) -> bool {
        if matches!(action, OFFER | ACCEPT) && self.conflicts(id) != 0 {
            return false;
        }
        if action == ACCEPT && self.pending.contains_key(&target) {
            return false;
        }
        let p = &mut self.people;
        if id == 0 || caller == ActorId::zero() {
            return false;
        }
        if action == OFFER {
            if !p.playable(caller, id, now)
                || target == ActorId::zero()
                || p.token(target) != 0
                || ticket != 0
            {
                return false;
            }
            let Some(end) = now.checked_add(self.rules.at(now).ttl) else {
                return false;
            };
            let h = &mut p.handovers;
            let Some(next) = h.next.checked_add(1) else {
                return false;
            };
            h.clear(id);
            h.next = next;
            h.ready
                .insert(id, now + self.security.guards.get(&id).map_or(0, |g| g.1));
            h.offers.insert(id, (id, caller, target, h.next, end));
            h.incoming.insert((target, end, id), ());
            return true;
        }
        let Some((_, from, to, number, _)) = p.handovers.active(id, now) else {
            return false;
        };
        if ticket != number || p.token(from) != id || target != to {
            return false;
        }
        match action {
            ACCEPT if caller == to && p.token(to) == 0 && now >= p.handovers.ready[&id] => {
                let index = p
                    .handovers
                    .history
                    .len()
                    .checked_add(1)
                    .expect("history full");
                let nonce = p.handovers.deposit(id).map_or(0, |key| key.1);
                let Some(control) = p.control.get_mut(id) else {
                    return false;
                };
                control.accepted(index, ticket, nonce, self.security.revision(id));
                self.security.clear(id);
                // Only the controller changes. No iteration over land or inventory.
                p.tokens.remove(&from);
                p.tokens.insert(to, id);
                p.serials.insert(id, to);
                let history = &mut p.handovers.history;
                history.push((id, from, to, now, msg_id));
            }
            CANCEL if caller == from => (),
            DECLINE if caller == to => (),
            _ => return false,
        }
        p.handovers.clear(id);
        true
    }
}
