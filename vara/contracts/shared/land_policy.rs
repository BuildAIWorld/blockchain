// Frozen at disclosure under the rule version locked by that round.
pub fn deadline(revealed_at: u32, priority: u32) -> u32 {
    revealed_at.saturating_add(priority)
}

pub fn can_buy(buyer: u64, discoverer: u64, until: u32, now: u32) -> bool {
    now >= until || buyer == discoverer
}

pub fn can_prepare(class: i8) -> bool {
    (1..=3).contains(&class)
}
