// Signed claim entries, not unique cells. The purchase mask has exactly eight bits.
pub type Limits = (u8, u8, u8, u8);
pub const HARD: Limits = (20, 64, 8, 8);

pub fn valid((personal, entries, players, purchase): Limits) -> bool {
    personal > 0
        && personal <= HARD.0
        && personal <= entries
        && entries <= HARD.1
        && players > 0
        && players <= HARD.2
        && purchase > 0
        && purchase <= HARD.3
}
