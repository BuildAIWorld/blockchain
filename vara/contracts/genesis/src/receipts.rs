use super::*;

// State 0 rejected, 1 registered, 2 completed, 3 expired.
// Refund is the amount routed back, not proof of wallet delivery.
pub type Key = (ActorId, u128);
pub type Receipt = (u8, u8, u32, Vec<Id>, u128, u128, u32);
impl Matrix {
    pub fn resolve(&mut self, who: TokenId, ids: &[Id], paid: u128, expired: bool) {
        if let Some(nonce) = self.registrations.remove(&who) {
            let won = ids
                .iter()
                .copied()
                .filter(|id| {
                    self.plots
                        .get(id)
                        .is_some_and(|p| p.discoverer == who && p.round == self.round)
                })
                .collect();
            let key = (self.people.serials[&who], nonce);
            let rules = self.receipts[&key].6;
            self.receipts.insert(
                key,
                (
                    1,
                    if expired { 3 } else { 2 },
                    self.round,
                    won,
                    paid,
                    FEE * ids.len() as u128 - paid,
                    rules,
                ),
            );
        }
    }
}
