use super::*;
impl Matrix {
    // Public resources and titled plots only. Unsold deposits stay intact.
    pub fn harvest(&mut self, who: ActorId, id: Id, kind: u8, remaining: u32, n: u32) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        if p.sale && p.owner != who || !matches!(n, 1..=10) {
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
        self.extracted[kind as usize] += n as u64;
        self.harvests += 1;
        true
    }
}
