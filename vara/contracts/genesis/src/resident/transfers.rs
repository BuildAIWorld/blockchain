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
    pub ready: BTreeMap<TokenId, u32>,
    deposits: BTreeMap<TokenId, Key>,
    offers: BTreeMap<TokenId, Offer>,
    incoming: BTreeMap<(ActorId, u32, TokenId), ()>,
    pub history: protocol::log::Log<Transfer>,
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
impl residents::Residents {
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
impl Matrix {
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
                self.round,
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

#[cfg(test)]
mod tests {
    use super::*;
    const A: ActorId = ActorId::new([1; 32]);
    const B: ActorId = ActorId::new([2; 32]);
    const C: ActorId = ActorId::new([3; 32]);
    fn base() -> Matrix {
        let mut m = Matrix::create([2; 32]);
        let site = m.centers[0];
        m.plots.get_mut(&site).unwrap().elevation = 1;
        assert!(m.enroll(
            A,
            1,
            (0, site, 5, 100, MessageId::zero(), String::from("A"), 19, 1)
        ));
        m
    }
    #[test]
    fn one_deposit_per_offer_and_only_successful_acceptance_charges() {
        let mut m = base();
        let msg = MessageId::zero();
        for (n, value) in [(1, 0), (2, IDENTITY_FEE / 2), (3, IDENTITY_FEE + 1)] {
            assert_eq!(
                m.handover_request((A, n), OFFER, 1, B, 0, 5, msg, value),
                Result::Rejected
            );
            assert_eq!(m.receipts[&(A, n)].5, value);
        }
        for (n, who, action) in [(4, A, CANCEL), (5, B, DECLINE)] {
            let ticket = n as u64 - 3;
            assert_eq!(
                m.handover_request((A, n), OFFER, 1, B, 0, 6, msg, IDENTITY_FEE),
                Result::Held(ticket)
            );
            assert_eq!(
                m.handover_request((who, 10 + n), action, 1, B, ticket, 7, msg, 0),
                Result::Refund(A)
            );
            assert_eq!(m.receipts[&(A, n)].5, IDENTITY_FEE);
            assert_eq!(m.expire_offer(1, Some(ticket), 900), None);
        }
        assert_eq!(
            m.handover_request((A, 6), OFFER, 1, B, 0, 8, msg, IDENTITY_FEE),
            Result::Held(3)
        );
        assert_eq!(m.expire_offer(1, Some(3), 7 + TTL), None);
        assert_eq!(m.expire_offer(1, Some(3), 8 + TTL), Some(A));
        assert_eq!(m.expire_offer(1, Some(3), 8 + TTL), None);
        assert_eq!(m.receipts[&(A, 6)].5, IDENTITY_FEE);
        assert_eq!(
            m.handover_request((A, 7), OFFER, 1, B, 0, 610, msg, IDENTITY_FEE),
            Result::Held(4)
        );
        assert_eq!(m.expire_offer(1, Some(3), 610 + TTL), None);
        assert_eq!(
            m.handover_request((B, 8), ACCEPT, 1, B, 4, 611, msg, IDENTITY_FEE),
            Result::Rejected
        );
        assert_eq!(m.receipts[&(B, 8)].5, IDENTITY_FEE);
        assert_eq!(
            m.handover_request((B, 9), ACCEPT, 1, B, 4, 612, msg, 0),
            Result::Paid
        );
        assert_eq!(m.receipts[&(A, 7)].4, IDENTITY_FEE);
        assert_eq!(m.receipts[&(B, 9)].4, 0);
        assert_eq!(m.expire_offer(1, Some(4), 610 + TTL), None);
        assert!(m.people.handovers.deposits.is_empty());
    }

    #[test]
    fn only_recipient_can_claim_once_and_every_asset_follows() {
        let mut m = base();
        let site = m.centers[0];
        let msg = MessageId::zero();
        let record = m.people.records[&1].clone();
        assert!(m.buy(1, &[site], 0));
        assert!(m.harvest(1, site, 0, m.plots[&site].wood, 1));
        let priority = m.plots.get_mut(&(site + 1)).unwrap();
        priority.discoverer = 1;
        priority.until = 100;
        assert!(!m.transfer(B, OFFER, 1, C, 0, 7, msg));
        assert!(!m.transfer(A, OFFER, 1, A, 0, 7, msg));
        assert!(!m.transfer(A, OFFER, 1, ActorId::zero(), 0, 7, msg));
        m.pending.insert(1, vec![site + 2]);
        assert!(!m.transfer(A, OFFER, 1, B, 0, 7, msg));
        m.pending.clear();
        assert!(m.transfer(A, OFFER, 1, B, 0, 8, msg));
        assert!(!m.people.playable(A, 1, 8));
        assert!(!m.transfer(C, ACCEPT, 1, B, 1, 9, msg));
        assert!(!m.transfer(B, ACCEPT, 1, C, 1, 9, msg));
        assert!(m.transfer(B, ACCEPT, 1, B, 1, 9, msg));
        assert!(!m.transfer(B, ACCEPT, 1, B, 1, 9, msg));
        assert!(!m.people.playable(A, 1, 10));
        assert!(m.people.playable(B, 1, 10));
        assert_eq!(m.people.holder(m.plots[&site].owner), B);
        assert_eq!(m.inventory[&m.people.token(B)], [1, 0]);
        assert!(m.buy(m.people.token(B), &[site + 1], 10));
        assert_eq!(m.people.records[&1], record);
        assert!(!m.enroll(A, 2, record.1.clone()));
        assert!(!m.enroll(B, 3, record.1));
        assert_eq!(
            *m.people.handovers.history.get(1).unwrap(),
            (1, A, B, 9, msg)
        );
        assert!(m.transfer(B, OFFER, 1, A, 0, 11, msg));
        assert!(m.transfer(A, ACCEPT, 1, A, 2, 12, msg));
        assert!(m.people.playable(A, 1, 13));
    }
    #[test]
    fn other_residents_and_unfinished_offers_keep_their_versions() {
        let mut m = base();
        let site = m.centers[0];
        let msg = MessageId::zero();
        assert!(m.enroll(C, 1, (0, site, 5, 100, msg, String::from("C"), 1, 1)));
        assert!(m.transfer(A, OFFER, 1, B, 0, 1, msg));
        assert!(!m.transfer(C, ACCEPT, 1, B, 1, 2, msg));
        assert_eq!(m.people.version(1), 1);
        assert!(m.transfer(B, DECLINE, 1, B, 1, 2, msg));
        assert_eq!(m.people.version(1), 1);
        assert!(m.transfer(A, OFFER, 1, B, 0, 3, msg));
        assert!(m.people.playable(A, 1, 3 + TTL));
        assert_eq!(m.people.version(1), 1);
        assert!(m.transfer(A, OFFER, 1, B, 0, 4 + TTL, msg));
        assert!(m.transfer(B, ACCEPT, 1, B, 3, 5 + TTL, msg));
        assert_eq!(m.people.version(1), 2);
        assert_eq!(m.people.version(2), 1);
        assert_eq!(m.people.version(3), 0);
        assert!(m.authorized(C, (protocol::RESIDENT, 2), (1, RULE_VERSION), 1, 6 + TTL));
    }

    #[test]
    fn stale_authority_never_revives_after_round_trip() {
        let mut m = base();
        let msg = MessageId::zero();
        let subject = (protocol::RESIDENT, 1);
        let initial = (1, RULE_VERSION);
        assert!(m.authorized(A, subject, initial, 2, 1));
        assert!(!m.authorized(A, (protocol::PLOT, 1), initial, 2, 1));
        assert!(!m.authorized(A, subject, initial, 255, 1));
        assert!(!m.authorized(A, subject, (1, RULE_VERSION + 1), 2, 1));
        assert!(!m.authorized(B, subject, initial, 2, 1));
        assert!(m.transfer(A, OFFER, 1, B, 0, 1, msg));
        assert!(!m.authorized(A, subject, initial, 2, 2));
        assert!(m.authorized(B, subject, initial, ACCEPT, 2));
        assert!(m.transfer(A, CANCEL, 1, B, 1, 2, msg));
        assert_eq!(m.people.version(1), 1);
        assert!(m.transfer(A, OFFER, 1, B, 0, 3, msg));
        assert!(m.transfer(B, ACCEPT, 1, B, 2, 4, msg));
        assert!(m.authorized(B, subject, (2, RULE_VERSION), 2, 5));
        assert!(m.transfer(B, OFFER, 1, A, 0, 5, msg));
        assert!(m.transfer(A, ACCEPT, 1, A, 3, 6, msg));
        assert!(!m.authorized(A, subject, initial, 2, 7));
        assert!(m.authorized(A, subject, (3, RULE_VERSION), 2, 7));
        assert_eq!(m.people.records[&1].0, A);
    }

    #[test]
    fn expiry_cancel_decline_replay_and_occupied_recipient() {
        let mut m = base();
        let msg = MessageId::zero();
        assert!(m.transfer(A, OFFER, 1, B, 0, 1, msg));
        assert!(m.people.playable(A, 1, 1 + TTL));
        assert!(!m.transfer(B, ACCEPT, 1, B, 1, 1 + TTL, msg));
        assert!(m.transfer(A, OFFER, 1, B, 0, 2 + TTL, msg));
        assert!(!m.transfer(B, ACCEPT, 1, B, 1, 3 + TTL, msg));
        assert!(!m.transfer(C, CANCEL, 1, B, 2, 3 + TTL, msg));
        assert!(m.transfer(A, CANCEL, 1, B, 2, 3 + TTL, msg));
        assert!(m.transfer(A, OFFER, 1, B, 0, 4 + TTL, msg));
        assert!(m.transfer(B, DECLINE, 1, B, 3, 5 + TTL, msg));
        assert!(m.people.handovers.inbox(B, 5 + TTL).is_empty());
        assert!(m.transfer(A, OFFER, 1, B, 0, 6 + TTL, msg));
        let record = m.people.records[&1].1.clone();
        assert!(m.enroll(B, 2, record));
        assert!(!m.transfer(B, ACCEPT, 1, B, 4, 7 + TTL, msg));
        assert_eq!(m.people.token(B), 2);
        assert_eq!(m.people.token(A), 1);
        assert!(m.transfer(A, CANCEL, 1, B, 4, 8 + TTL, msg));
        assert!(!m.transfer(A, OFFER, 1, B, 0, 9 + TTL, msg));
    }
}
