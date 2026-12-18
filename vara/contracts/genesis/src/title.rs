use super::*;
impl Matrix {
    pub fn buy(&mut self, buyer: ActorId, ids: &[Id], now: u32) -> bool {
        if ids.is_empty()
            || ids.len() > MAX_BATCH
            || ids.iter().enumerate().any(|(i, id)| {
                ids[..i].contains(id)
                    || !self.plots.get(id).is_some_and(|p| {
                        p.sale
                            && p.owner == ActorId::zero()
                            && (now >= p.until || p.discoverer == buyer)
                    })
            })
        {
            return false;
        }
        for id in ids {
            self.plots.get_mut(id).unwrap().owner = buyer;
        }
        self.sales += ids.len() as u64;
        self.burn += PRICE / 2 * ids.len() as u128;
        true
    }
}
