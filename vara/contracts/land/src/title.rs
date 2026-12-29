use crate::*;
pub const NO_WORK: u8 = 1;
pub const NO_TRANSFER: u8 = 2;
pub const NO_HARVEST: u8 = 4;
#[derive(Default, Clone, Copy, Debug, PartialEq, Encode, Decode)]
#[codec(crate=scale_codec)]
pub struct Rights {
    pub revision: u64,
    pub jurisdiction: u64,
    pub user: TokenId,
    pub restrictions: u8,
    pub fixture: u64,
    pub order: u64,
}
impl Rights {
    pub fn unlocked(&self, restriction: u8) -> bool {
        self.order == 0 && self.restrictions & restriction == 0
    }
    pub fn bump(&mut self) {
        self.revision = self.revision.checked_add(1).expect("title version");
    }
}

#[derive(Default, Clone, Copy, Encode, Decode)]
#[codec(crate=scale_codec)]
pub(crate) struct Title {
    pub owner: TokenId,
    pub rights: Rights,
    pub prepared: bool,
}

impl State {
    pub(crate) fn title_at(&self, id: CoordinateKey) -> Title {
        self.titles.get(&id).copied().unwrap_or_default()
    }

    pub fn buy(&mut self, facts: &Facts, buyer: TokenId, ids: &[CoordinateKey], now: u32) -> bool {
        if buyer == 0
            || ids.is_empty()
            || ids.len() > MAX_PURCHASE
            || ids.iter().enumerate().any(|(i, id)| {
                let p = self.title_at(*id);
                ids[..i].contains(id)
                    || p.owner != 0
                    || p.rights.revision != 0
                    || p.rights.jurisdiction != 0
                    || !p.rights.unlocked(NO_TRANSFER)
                    || !facts.get(*id).is_some_and(|(who, _, until, ..)| {
                        land_policy::can_buy(buyer, who, until, now)
                    })
            })
        {
            return false;
        }
        for &id in ids {
            if !self.assets.ground.contains_key(&id) && !self.titles.contains_key(&id) {
                self.touched += 1;
            }
            let plot = self.titles.entry(id).or_default();
            plot.owner = buyer;
            plot.rights.bump();
        }
        self.sales += ids.len() as u64;
        let r = self.rules.at(now);
        self.burn += rules::split(r.buy * ids.len() as u128, r.buy_burn_bps).0;
        true
    }
}
