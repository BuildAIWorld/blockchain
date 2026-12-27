// Per-resident targets, round entries, residents, purchase targets and travel steps.
pub type Limits = (u8, u8, u8, u16, u16);
pub const HARD: Limits = (20, 64, 8, 1024, 4096);

pub fn valid((personal, entries, players, purchase, steps): Limits) -> bool {
    personal > 0
        && personal <= HARD.0
        && personal <= entries
        && entries <= HARD.1
        && players > 0
        && players <= HARD.2
        && purchase > 0
        && purchase <= HARD.3
        && steps > 0
        && steps <= HARD.4
}
