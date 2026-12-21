use super::*;
impl Matrix {
    pub fn prepare(&mut self, who: TokenId, id: Id) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        if !p.rights.unlocked(assets::NO_WORK)
            || (p.rights.user != 0 && p.rights.user != who)
            || who == 0
            || p.owner != who
            || p.prepared
            || !(1..=3).contains(&p.elevation)
        {
            return false;
        }
        let Some(stock) = self.inventory.get_mut(&who) else {
            return false;
        };
        if !assets::move_stock(stock, &mut self.assets.spent, assets::CLEAR) {
            return false;
        }
        for i in 0..2 {
            self.assets.hand[i] -= assets::CLEAR[i];
        }
        p.rights.bump();
        p.prepared = true;
        self.prepared += 1;
        true
    }
}
