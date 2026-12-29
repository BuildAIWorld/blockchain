// World chooses initial stocks and priority. Re-delivery never changes title,
// the remaining deposits or the original priority deadline.
use crate::*;
pub type Parcel = (CoordinateKey, u64, i8, u32, u32, [u32; 2]);
// No owner, rights or mutable balances are allocated by delivery.
pub type Original = (u64, i8, u32, u32, [u32; 2]);

#[derive(Default, Clone, Copy)]
pub struct Plot {
    pub wood: u32,
    pub ore: u32,
    pub owner: u64,
    pub rights: assets::Rights,
    pub prepared: bool,
}
impl State {
    pub(crate) fn plot(&self, id: CoordinateKey) -> Option<Plot> {
        let [wood, ore] = self.originals.get(&id)?.4;
        Some(self.plots.get(&id).copied().unwrap_or_else(|| Plot {
            wood,
            ore,
            ..Default::default()
        }))
    }

    pub fn receive(&mut self, row: Parcel) -> bool {
        let (id, discoverer, elevation, until, round, initial) = row;
        let original = (discoverer, elevation, until, round, initial);
        if let Some(old) = self.originals.get(&id) {
            if old != &original {
                self.conflicts
                    .insert(id, Blake2s256::digest(row.encode()).into());
            }
            return !self.conflicts.contains_key(&id);
        }
        if id >= 1 << 40 || self.originals.len() as u64 >= continent::CAP {
            return false;
        }
        let next = [
            self.delivered[0] + u64::from(initial[0]),
            self.delivered[1] + u64::from(initial[1]),
        ];
        if next[0] > WOOD || next[1] > ORE {
            return false;
        }
        self.delivered = next;
        self.originals.insert(id, original);
        true
    }
}
pub struct Delivery<'a>(pub &'a Land);
#[service]
impl Delivery<'_> {
    #[export]
    pub fn accept(&mut self, rows: Vec<Parcel>) -> bool {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active()
            || !b.manifest.matches(WORLD, msg::source())
            || rows.is_empty()
            || rows.len() > 32
        {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        let mut ok = true;
        for row in rows {
            ok &= s.receive(row);
        }
        ok
    }
    #[export]
    pub fn allocation(&self) -> (u64, u64) {
        let s = self.0.state.borrow();
        (s.originals.len() as u64, s.plots.len() as u64)
    }
    #[export]
    pub fn receipt(&self, plot: Point) -> Option<([u8; 32], Option<[u8; 32]>)> {
        let s = self.0.state.borrow();
        let id = to_key(plot);
        let digest = Blake2s256::digest((id, s.originals.get(&id)?).encode()).into();
        Some((digest, s.conflicts.get(&id).copied()))
    }
}
