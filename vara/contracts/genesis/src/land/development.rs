use crate::*;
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
        if !inventory::debit(
            &mut self.inventory,
            who,
            &mut self.assets.hand,
            &mut self.assets.spent,
            assets::CLEAR,
        ) {
            return false;
        }
        p.rights.bump();
        p.prepared = true;
        self.prepared += 1;
        true
    }
}
