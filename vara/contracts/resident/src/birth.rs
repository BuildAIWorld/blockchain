// One application per signer. The only reversible decision is Preparing.
// The original request and its payment remain correlated across all messages.
use crate::*;
use manifest::{CATALOG, Hash, WORLD};
const PREPARE: [u8; 16] = 0x474d0110bc23f348248da18101000000u128.to_be_bytes();
const DECIDE: [u8; 16] = 0x474d0110bc23f348248da18100000000u128.to_be_bytes();
const TYPE_AT: [u8; 16] = 0x474d0110eef819ddda13110d04000000u128.to_be_bytes();
type Edition = (u32, Hash);
#[derive(Clone, Copy, PartialEq)]
enum Decision {
    Preparing,
    Cancel,
    Commit(u64, u32, u64, u8, Hash),
}
#[derive(Clone)]
pub(crate) struct Application {
    nonce: u128,
    tile: CoordinateKey,
    appearance: (String, u32, u8),
    edition: Option<Edition>,
    decision: Decision,
}
impl State {
    fn application(&self, key: Key) -> Option<&Application> {
        self.pending.get(&key.0).filter(|p| p.nonce == key.1)
    }
    fn eligible(&self, key: Key, now: u32) -> bool {
        let o = &self.funds.orders[&key];
        let r = self.rules.at(now);
        !self.people.minted.contains_key(&key.0)
            && !self.people.tokens.contains_key(&key.0)
            && o.terms.0 == r.id
            && o.attached == r.birth
            && now < o.terms.1
            && self.lifecycle.permits(6, now)
    }
    fn decide(
        &mut self,
        key: Key,
        region: Option<u8>,
        model: Option<Edition>,
        now: u32,
        time: u64,
    ) {
        let Some(app) = self.application(key) else {
            return;
        };
        if app.decision != Decision::Preparing {
            return;
        }
        let decision = match (region, model) {
            (Some(region), Some((revision, digest)))
                if usize::from(region) < self.people.origins.len()
                    && self.eligible(key, now)
                    && app
                        .edition
                        .map_or(revision == 0, |edition| edition == (revision, digest)) =>
            {
                let id = self.people.control.push(Default::default());
                Decision::Commit(id, now, time, region, digest)
            }
            _ => Decision::Cancel,
        };
        self.pending.get_mut(&key.0).unwrap().decision = decision;
    }
    fn complete(&mut self, key: Key) -> bool {
        if self.application(key).is_none() {
            return false;
        }
        let who = key.0;
        let a = self.pending.remove(&who).unwrap();
        let o = self.funds.orders.get_mut(&key).unwrap();
        let receipt = self.receipts.get_mut(&key).unwrap();
        match a.decision {
            Decision::Preparing => unreachable!(),
            Decision::Cancel => {
                receipt.1 = 0;
                receipt.5 = o.attached;
                false
            }
            Decision::Commit(id, now, time, region, digest) => {
                let (name, model, gender) = a.appearance;
                let p = &mut self.people;
                assert!(p.minted.insert(who, id).is_none() && p.tokens.insert(who, id).is_none());
                assert!(p.serials.insert(id, who).is_none());
                p.origins[region as usize] += 1;
                p.digests.insert(id, digest);
                p.records.insert(
                    id,
                    (
                        who,
                        (id, a.tile, now, time, o.source, name, model, gender),
                        a.edition.map_or(0, |e| e.0),
                    ),
                );
                o.terms.2 = id;
                o.terms.3 = o.attached;
                o.terms.5 = now;
                o.terms.6 = now;
                receipt.1 = 2;
                receipt.4 = o.attached;
                true
            }
        }
    }
}
pub struct Birth<'a>(pub &'a Resident);
impl Birth<'_> {
    async fn drive(&self, key: Key) -> bool {
        let peers = &self.0.binding.manifest.peers;
        let Some(app) = self.0.state.borrow().application(key).cloned() else {
            return false;
        };
        if app.decision == Decision::Preparing {
            let mut region = None;
            let mut edition = None;
            if self.0.state.borrow().eligible(key, exec::block_height()) {
                let model = app.appearance.1;
                let Some(answer) =
                    calls::ask(peers[WORLD], PREPARE, 6, (key, app.tile, app.appearance)).await
                else {
                    return false;
                };
                region = answer;
                if region.is_some() {
                    let Some(reply) = calls::ask(peers[CATALOG], TYPE_AT, 2, (1u32, model)).await
                    else {
                        return false;
                    };
                    edition = reply;
                }
            }
            self.0.state.borrow_mut().decide(
                key,
                region,
                edition,
                exec::block_height(),
                exec::block_timestamp(),
            );
        }
        let instruction = match self.0.state.borrow().application(key).map(|a| a.decision) {
            Some(Decision::Commit(id, now, ..)) => Some((id, now)),
            Some(Decision::Cancel) => None,
            _ => return false,
        };
        if calls::ask(peers[WORLD], DECIDE, 6, (key, instruction)).await != Some(true) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        if s.application(key).is_none() {
            return false;
        }
        let accepted = s.complete(key);
        if accepted {
            let order = &s.funds.orders[&key];
            let (source, token) = (order.source, order.terms.2);
            s.activity.emit(
                peers[WORLD],
                1,
                source,
                key,
                token,
                exec::block_height(),
                app.tile.encode(),
            );
        }
        s.disburse_to(key, self.0.binding.manifest.peers[manifest::TREASURY]);
        accepted
    }
}
#[service]
impl Birth<'_> {
    #[export]
    pub async fn apply(
        &mut self,
        nonce: u128,
        tile: Point,
        name: String,
        model: u32,
        gender: u8,
        rules: u32,
        valid_before: u32,
        scope: (u32, u32),
        edition: Option<Edition>,
    ) -> CommandReply<bool> {
        let key = (msg::source(), nonce);
        let value = msg::value();
        let now = exec::block_height();
        let tile = to_key(tile);
        let valid = match edition {
            None => validation::valid(&name, model, gender),
            Some((revision, digest)) => {
                revision > 0 && digest != [0; 32] && validation::valid_profile(&name, model, gender)
            }
        };
        {
            let mut s = self.0.state.borrow_mut();
            if !self.0.binding.active()
                || scope != (0, 1)
                || nonce == 0
                || rules == 0
                || tile == CoordinateKey::MAX
                || !valid
                || key.0 == ActorId::zero()
                || value > rules::MAX_PRICE
                || s.pending.contains_key(&key.0)
                || s.receipts.contains_key(&key)
                || s.lifecycle.phase(now) >= 2
            {
                return CommandReply::new(false).with_value(value);
            }
            let r = s.rules.at(now);
            s.funds.open(key, msg::id(), now, value);
            s.funds.orders.get_mut(&key).unwrap().terms = (
                rules,
                valid_before,
                0,
                0,
                vec![tile],
                0,
                0,
                self.0.binding.manifest.treasury(),
                vec![0],
            );
            let ok = s.eligible(key, now);
            s.receipts.insert(
                key,
                (
                    6,
                    ok as u8,
                    0,
                    vec![tile],
                    0,
                    if ok { 0 } else { value },
                    r.id,
                ),
            );
            if !ok {
                s.disburse_to(key, self.0.binding.manifest.peers[manifest::TREASURY]);
                return CommandReply::new(false);
            }
            s.pending.insert(
                key.0,
                Application {
                    nonce,
                    tile,
                    appearance: (name, model, gender),
                    edition,
                    decision: Decision::Preparing,
                },
            );
        }
        CommandReply::new(self.drive(key).await)
    }
    #[export]
    pub async fn recover(&mut self, key: Key) -> bool {
        require_zero_value();
        self.drive(key).await
    }
    #[export]
    pub fn pending(&self, who: ActorId) -> Option<(u128, u8, u64)> {
        let s = self.0.state.borrow();
        let a = s.pending.get(&who)?;
        Some(match a.decision {
            Decision::Preparing => (a.nonce, 1, 0),
            Decision::Commit(id, ..) => (a.nonce, 2, id),
            Decision::Cancel => (a.nonce, 3, 0),
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const KEY: Key = (ActorId::new([23; 32]), 4);
    fn prepare(edition: Option<Edition>) -> State {
        let mut s = State::default();
        s.people.origins = vec![0; 4];
        let value = identity_fee::IDENTITY_FEE;
        s.funds.open(KEY, MessageId::new([2; 32]), 3, value);
        let order = s.funds.orders.get_mut(&KEY).unwrap();
        order.terms.0 = 1;
        order.terms.1 = 10;
        s.receipts.insert(KEY, (6, 1, 0, vec![11], 0, 0, 1));
        s.pending.insert(
            KEY.0,
            Application {
                nonce: KEY.1,
                tile: 11,
                appearance: ("Devil".into(), 15, 2),
                edition,
                decision: Decision::Preparing,
            },
        );
        s
    }
    #[test]
    fn lost_confirmation_is_not_a_second_mint_or_a_refund() {
        for edition in [None, Some((1, [4; 32]))] {
            let mut s = prepare(edition);
            s.decide(KEY, Some(3), edition.or(Some((0, [3; 32]))), 4, 1500);
            assert!(!s.people.minted.contains_key(&KEY.0));
            assert_eq!(s.funds.pending, identity_fee::IDENTITY_FEE);
            s.decide(KEY, None, None, 20, 2200);
            assert!(s.complete(KEY));
            assert!(!s.complete(KEY));
            let p = &s.people;
            assert_eq!(p.records[&1].1.2, 4);
            assert_eq!(p.records[&1].1.3, 1500);
            assert_eq!(p.records[&1].2, edition.map_or(0, |e| e.0));
            assert_eq!(p.origins[3], 1);
            assert_eq!(p.version(1), 1);
            assert_eq!(s.receipts[&KEY].5, 0);
        }
    }
    #[test]
    fn invalid_place_expired_quote_and_stale_edition_refund_in_full() {
        for (region, rev, now) in [(None, 0, 4), (Some(1), 0, 10), (Some(1), 2, 4)] {
            let mut s = prepare(None);
            s.decide(KEY, region, Some((rev, [1; 32])), now, 410);
            assert!(!s.complete(KEY));
            assert!(s.people.tokens.is_empty());
            assert!(s.pending.is_empty());
            assert_eq!(s.receipts[&KEY].5, identity_fee::IDENTITY_FEE);
        }
    }
}
