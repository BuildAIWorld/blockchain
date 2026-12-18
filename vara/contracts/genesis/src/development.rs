use super::*;
impl Matrix {
    pub fn prepare(&mut self, who: ActorId, id: Id) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        if who == ActorId::zero() || p.owner != who || p.prepared || !(1..=3).contains(&p.elevation)
        {
            return false;
        }
        let Some(stock) = self.inventory.get_mut(&who) else {
            return false;
        };
        if stock[0] < 2 || stock[1] < 1 {
            return false;
        }
        stock[0] -= 2;
        stock[1] -= 1;
        p.prepared = true;
        self.prepared += 1;
        true
    }
}
