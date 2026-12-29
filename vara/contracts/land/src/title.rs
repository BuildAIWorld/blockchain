use crate::*;
impl State {
    pub fn buy(&mut self, buyer: TokenId, ids: &[CoordinateKey], now: u32) -> bool {
        if buyer == 0
            || ids.is_empty()
            || ids.len() > MAX_PURCHASE
            || ids.iter().enumerate().any(|(i, id)| {
                ids[..i].contains(id)
                    || self.conflicts.contains_key(id)
                    || !self.plot(*id).is_some_and(|p| {
                        p.rights.revision == 0
                            && p.rights.jurisdiction == 0
                            && p.rights.unlocked(assets::NO_TRANSFER)
                            && p.owner == 0
                            && (now >= self.originals[id].2 || self.originals[id].0 == buyer)
                    })
            })
        {
            return false;
        }
        for id in ids {
            let mut plot = self.plot(*id).unwrap();
            plot.owner = buyer;
            plot.rights.bump();
            self.plots.insert(*id, plot);
        }
        self.sales += ids.len() as u64;
        let r = self.rules.at(now);
        self.burn += rules::split(r.buy * ids.len() as u128, r.buy_burn_bps).0;
        true
    }
}
