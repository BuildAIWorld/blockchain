// Isolated comparison only. The original Land rules operate on the revealed
// row itself. No forwarding, reminting, workshop issue or second inventory.
type Land = World;
mod trade {
    pub type Book = ();
}
const MAX_BATCH: usize = 4;
#[path = "../../land/src/assets.rs"]
mod assets;
#[path = "../../land/src/development.rs"]
mod development;
#[path = "../../land/src/estate.rs"]
mod estate;
#[path = "../../land/src/inventory.rs"]
mod inventory;
#[path = "../../land/src/operations.rs"]
mod operations;
#[path = "../../land/src/purchase.rs"]
mod purchase;
#[path = "../../land/src/resources.rs"]
mod resources;
#[path = "../../land/src/title.rs"]
mod title;
pub use estate::Estate;
pub use operations::Operations;

#[derive(Default)]
pub struct Scopes {
    movement: sample_lock::SampleLock,
    land: sample_lock::SampleLock,
}
impl Scopes {
    fn scope(&mut self, action: u8) -> &mut sample_lock::SampleLock {
        if matches!(action, 3 | 4) {
            &mut self.land
        } else {
            &mut self.movement
        }
    }
    fn retain(&mut self, key: Key, terms: obligation::Terms) {
        self.scope(terms.0).retain(key, terms)
    }
    fn consume(
        &mut self,
        who: ActorId,
        action: u8,
        id: u64,
        epoch: u64,
        rule: u32,
        now: u32,
    ) -> bool {
        self.scope(action)
            .consume(who, action, id, epoch, rule, now)
    }
    fn wait(&mut self, key: Key) {
        self.movement.wait(key)
    }
    fn retained(&mut self, key: Key) -> bool {
        self.movement.retained(key) || self.land.retained(key)
    }
    fn detach(&mut self, key: Key) -> bool {
        self.movement.detach(key) && self.land.detach(key)
    }
}
