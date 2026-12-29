use crate::*;
impl State {
    pub fn prepare(&mut self, facts: &Facts, who: TokenId, id: CoordinateKey) -> bool {
        let Some(p) = self.titles.get_mut(&id) else {
            return false;
        };
        if !p.rights.unlocked(title::NO_WORK)
            || (p.rights.user != 0 && p.rights.user != who)
            || who == 0
            || p.owner != who
            || p.prepared
            || !facts
                .get(id)
                .is_some_and(|row| land_policy::can_prepare(row.1))
        {
            return false;
        }
        if !inventory::debit(
            &mut self.assets.inventory,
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
