use super::*;

// Keep a stable path to the precise bytes voters signed after either
// authority rotates. No unbounded enumerations of proposals or voters.
pub struct Review<'a>(pub(crate) &'a WorldRegistry);
#[service]
impl Review<'_> {
    #[export]
    pub fn preimage(&self, seq: u64) -> Option<([u8; 32], Vec<u8>)> {
        self.0.polity.borrow().as_ref()?.archive.get(&seq).cloned()
    }
    #[export]
    pub fn nomination(&self) -> Option<(ActorId, u32)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let c = g.changes.get(&g.pending(TECH, exec::block_height())?)?;
        Some((c.next, c.until))
    }
}
