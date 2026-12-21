use super::*;
impl Matrix {
    // Public resources and titled plots only. Unsold deposits stay intact.
    pub fn harvest(&mut self, who: TokenId, id: Id, kind: u8, remaining: u32, n: u32) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        if who == 0
            || (p.sale && p.owner == 0)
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
        self.inventory.entry(who).or_default()[kind as usize] += n as u64;
        self.assets.hand[kind as usize] += n as u64;
        self.extracted[kind as usize] += n as u64;
        self.harvests += 1;
        true
    }
}
