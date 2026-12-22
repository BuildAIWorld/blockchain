// World chooses initial stocks and priority. Re-delivery never changes title,
// the remaining deposits or the original priority deadline.
use crate::*;
pub type Parcel = (Id, u64, bool, i8, u32, u32, [u32; 2]);
#[derive(Default)]
pub struct Plot {
    pub digest: [u8; 32],
    pub discoverer: u64,
    pub sale: bool,
    pub elevation: i8,
    pub until: u32,
    pub wood: u32,
    pub ore: u32,
    pub owner: u64,
    pub rights: assets::Rights,
    pub prepared: bool,
}
impl State {
    pub fn receive(&mut self, row: Parcel) -> bool {
        let (id, discoverer, sale, elevation, until, _, [wood, ore]) = row;
        let digest: [u8; 32] = Blake2s256::digest(row.encode()).into();
        if let Some(p) = self.plots.get(&id) {
            if p.digest != digest {
                self.conflicts.insert(id, digest);
            }
            return !self.conflicts.contains_key(&id);
        }
        let next = [
            self.delivered[0] + u64::from(wood),
            self.delivered[1] + u64::from(ore),
        ];
        if next[0] > WOOD || next[1] > ORE {
            return false;
        }
        self.delivered = next;
        self.plots.insert(
            id,
            Plot {
                digest,
                discoverer,
                sale,
                elevation,
                until,
                wood,
                ore,
                ..Default::default()
            },
        );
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
    pub fn receipt(&self, id: Id) -> Option<([u8; 32], Option<[u8; 32]>)> {
        let s = self.0.state.borrow();
        Some((s.plots.get(&id)?.digest, s.conflicts.get(&id).copied()))
    }
}
