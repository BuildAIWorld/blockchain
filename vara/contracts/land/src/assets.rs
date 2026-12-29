use crate::*;

use inventory::Stock;
pub const CLEAR: Stock = [2, 1];
#[derive(Default)]
pub struct Assets {
    pub ground: BTreeMap<CoordinateKey, [u32; 2]>,
    pub inventory: inventory::Balances,
    pub extracted: Stock,
    pub harvests: u64,
    pub trade: trade::Book,
    pub hand: Stock,
    pub escrow: Stock,
    pub installed: Stock,
    pub spent: Stock,
}
