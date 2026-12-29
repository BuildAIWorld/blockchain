use crate::*;
impl State {
    // Evaluate priority at execution, after asynchronous resident authorization.
    pub fn harvest(
        &mut self,
        who: TokenId,
        id: CoordinateKey,
        kind: u8,
        remaining: u32,
        n: u32,
        now: u32,
    ) -> bool {
        let Some(mut p) = self.plot(id) else {
            return false;
        };
        if who == 0
            || self.conflicts.contains_key(&id)
            || (p.owner == 0 && now < self.originals[&id].2)
            || !p.rights.unlocked(assets::NO_HARVEST)
            || (p.owner != 0
                && who
                    != if p.rights.user != 0 {
                        p.rights.user
                    } else {
                        p.owner
                    })
            || !matches!(n, 1..=10)
        {
            return false;
        }
        let stock = match kind {
            0 => &mut p.wood,
            1 => &mut p.ore,
            _ => return false,
        };
        if *stock != remaining || n > *stock {
            return false;
        }
        *stock -= n;
        self.plots.insert(id, p);
        self.credit_harvest(who, kind as usize, n as u64);
        true
    }
}
