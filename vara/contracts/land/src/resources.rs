use crate::*;

impl assets::Assets {
    pub fn remaining(&self, id: CoordinateKey, initial: [u32; 2]) -> [u32; 2] {
        self.ground.get(&id).copied().unwrap_or(initial)
    }

    fn extract(
        &mut self,
        who: TokenId,
        id: CoordinateKey,
        initial: [u32; 2],
        kind: u8,
        expected: u32,
        n: u32,
    ) -> bool {
        let mut stock = self.remaining(id, initial);
        let Some(balance) = stock.get_mut(kind as usize) else {
            return false;
        };
        if !(1..=10).contains(&n) || *balance != expected || n > *balance {
            return false;
        }
        *balance -= n;
        // Zero is a real exhausted deposit. Never fall back to the original.
        self.ground.insert(id, stock);
        self.credit_harvest(who, kind as usize, n as u64);
        true
    }
}

impl State {
    pub fn harvest(
        &mut self,
        facts: &Facts,
        who: TokenId,
        id: CoordinateKey,
        kind: u8,
        remaining: u32,
        n: u32,
        now: u32,
    ) -> bool {
        let Some((_, _, until, _, initial)) = facts.get(id) else {
            return false;
        };
        let p = self.title_at(id);
        let i = kind as usize;
        if i >= 2 || self.assets.extracted[i] + u64::from(n) > self.issued.1[i] {
            return false;
        }
        if who == 0
            || (p.owner == 0 && now < until)
            || !p.rights.unlocked(title::NO_HARVEST)
            || (p.owner != 0
                && who
                    != if p.rights.user != 0 {
                        p.rights.user
                    } else {
                        p.owner
                    })
        {
            return false;
        }
        let first = !self.titles.contains_key(&id) && !self.assets.ground.contains_key(&id);
        if !self.assets.extract(who, id, initial, kind, remaining, n) {
            return false;
        }
        self.touched += u64::from(first);
        true
    }
}
