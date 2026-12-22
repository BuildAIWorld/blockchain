use super::*;

impl Genesis {
    pub(super) fn order_terms(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(u32, u32, u64, u128, Vec<u64>, u32, u32, ActorId, u8)> {
        self.state
            .borrow()
            .funds
            .orders
            .get(&(who, nonce))
            .map(|o| o.terms.clone())
    }
    pub(super) fn money(&self) -> (u128, u128, u128, u128, u128, u128, u128) {
        let s = self.state.borrow();
        let f = &s.funds;
        (
            f.received, f.pending, f.due, f.sent, f.refunded, f.locked, 0,
        )
    }
    pub(super) fn order(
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
        let s = self.state.borrow();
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
    pub(super) fn retry_payment(&self, who: ActorId, nonce: u128, index: u8) -> bool {
        require_zero_value();
        if !self.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.state.borrow_mut();
        s.lifecycle.archive.is_none()
            && s.funds
                .attempt((who, nonce), index, exec::block_height(), funds::dispatch)
    }
    pub(super) fn receipt(&self, who: ActorId, nonce: u128) -> Option<Receipt> {
        self.state.borrow().receipts.get(&(who, nonce)).cloned()
    }
}
