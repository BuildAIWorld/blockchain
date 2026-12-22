// A request is sent only once by the signer-facing actor. A delayed response
// cannot spend an order already released or refunded by the recovery path.
use crate::*;
use manifest::{RESIDENT, ROOT};
use obligation::{Terms, Ticket};

const AUTHORIZE: [u8; 16] = 0x474d0110b90bf91ba434a1d300000000u128.to_be_bytes();
const RELEASE: [u8; 16] = 0x474d0110b90bf91ba434a1d301000000u128.to_be_bytes();

#[derive(Copy, Clone)]
pub struct Request {
    #[cfg(feature = "metering")]
    pub local: bool,
    pub source: MessageId,
    pub ticket: Ticket,
    pub opened: u32,
}
impl Request {
    pub fn begin(owner: &Owner, key: Key, terms: Terms, body: impl Encode) -> Option<Self> {
        let m = &owner.binding.manifest;
        let route = (m.peers[ROOT], m.peers[RESIDENT], exec::program_id(), 1);
        let source = msg::id();
        let digest = Blake2s256::digest((source, key, route, terms, body).encode()).into();
        let ticket = (key, route, terms, digest);
        let now = exec::block_height();
        let mut s = owner.state.borrow_mut();
        if !owner.binding.active()
            || !obligation::valid(ticket, route)
            || now >= terms.4
            || s.receipts.contains_key(&key)
            || s.inflight.contains_key(&key)
        {
            return None;
        }
        #[cfg(feature = "metering")]
        let local = s
            .probe
            .consume(key.0, terms.0, terms.1, terms.2, terms.3, now);
        let req = Self {
            #[cfg(feature = "metering")]
            local,
            source,
            ticket,
            opened: now,
        };
        #[cfg(feature = "metering")]
        if local {
            return Some(req);
        }
        s.inflight.insert(key, req);
        Some(req)
    }
    pub async fn check(self) -> bool {
        #[cfg(feature = "metering")]
        if self.local {
            return true;
        }
        calls::ask(self.ticket.1.1, AUTHORIZE, 6, (self.source, self.ticket)).await == Some(true)
    }
    pub(crate) fn take(self, s: &mut State) -> bool {
        #[cfg(feature = "metering")]
        if self.local {
            return true;
        }
        let key = self.ticket.0;
        if !s
            .inflight
            .get(&key)
            .is_some_and(|a| a.source == self.source)
        {
            return false;
        }
        s.inflight.remove(&key);
        s.record_release(self);
        true
    }
    pub(crate) fn reject(self, s: &mut State, project: ActorId) {
        let (key, _, (action, id, _, rule, end, value), _) = self.ticket;
        s.receipts
            .insert(key, (action, 0, 0, vec![], 0, value, rule));
        if value > 0 {
            s.funds.open(key, self.source, self.opened, value);
            s.funds.orders.get_mut(&key).unwrap().terms =
                (rule, end, id, 0, vec![], 0, 0, project, 0);
            s.disburse(key);
        }
    }
}
pub fn release(b: &manifest::Binding, source: MessageId, action: u8, id: u64, until: u32) -> bool {
    let mut data = RELEASE.to_vec();
    (source, action, id, until).encode_to(&mut data);
    msg::send_bytes_with_gas(b.manifest.peers[RESIDENT], data, 6_000_000_000, 0).is_ok()
}
pub struct Recovery<'a>(pub &'a Owner);
#[service]
impl Recovery<'_> {
    #[export]
    pub fn outstanding(&self, key: Key) -> Option<(MessageId, Terms, [u8; 32])> {
        let s = self.0.state.borrow();
        let a = s.inflight.get(&key)?;
        Some((a.source, a.ticket.2, a.ticket.3))
    }
    #[export]
    pub fn close(&mut self, key: Key) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let b = &self.0.binding;
        if let Some(req) = s.inflight.get(&key).copied() {
            let (action, id, _, _, until, _) = req.ticket.2;
            if exec::block_height() < until || !req.take(&mut s) {
                return false;
            }
            req.reject(&mut s, b.manifest.spec.3);
            return release(b, req.source, action, id, until);
        }
        #[cfg(feature = "metering")]
        if !s.probe.detach(key) {
            return false;
        }
        s.finish_action(b, key)
    }
}
