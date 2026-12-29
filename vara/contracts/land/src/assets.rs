use crate::*;

use inventory::Stock;
pub const CLEAR: Stock = [2, 1];
pub const NO_WORK: u8 = 1;
pub const NO_TRANSFER: u8 = 2;
pub const NO_HARVEST: u8 = 4;
#[derive(Default, Clone, Copy, Debug, PartialEq, Encode)]
#[codec(crate=scale_codec)]
pub struct Rights {
    pub revision: u64,
    pub jurisdiction: u64,
    pub user: TokenId,
    pub restrictions: u8,
    pub fixture: u64,
    pub order: u64,
}
impl Rights {
    pub fn unlocked(&self, restriction: u8) -> bool {
        self.order == 0 && self.restrictions & restriction == 0
    }
    pub fn bump(&mut self) {
        self.revision = self.revision.checked_add(1).expect("title version");
    }
}

#[derive(Default)]
pub struct Assets {
    pub trade: trade::Book,
    pub hand: Stock,
    pub escrow: Stock,
    pub installed: Stock,
    pub spent: Stock,
}
