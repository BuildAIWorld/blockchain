use super::*;
impl Matrix {
    pub fn buy(&mut self, buyer: TokenId, ids: &[Id], now: u32) -> bool {
        if buyer == 0
            || ids.is_empty()
            || ids.len() > MAX_BATCH
            || ids.iter().enumerate().any(|(i, id)| {
                ids[..i].contains(id)
                    || !self.plots.get(id).is_some_and(|p| {
                        p.rights.revision == 0
                            && p.rights.jurisdiction == 0
                            && p.rights.unlocked(assets::NO_TRANSFER)
                            && p.sale
                            && p.owner == 0
                            && (now >= p.until || p.discoverer == buyer)
                    })
            })
        {
            return false;
        }
        for id in ids {
            let plot = self.plots.get_mut(id).unwrap();
            plot.owner = buyer;
            plot.rights.bump();
        }
        self.sales += ids.len() as u64;
        self.burn += self.rules.at(now).buy / 2 * ids.len() as u128;
        true
    }
}
