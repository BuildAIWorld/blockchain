use crate::*;

pub type Stock = [u64; 2];
pub type Balances = BTreeMap<TokenId, Stock>;

pub fn move_stock(from: &mut Stock, to: &mut Stock, amount: Stock) -> bool {
    if (0..2).any(|i| from[i] < amount[i] || to[i].checked_add(amount[i]).is_none()) {
        return false;
    }
    for i in 0..2 {
        from[i] -= amount[i];
        to[i] += amount[i];
    }
    true
}

// Only transfers across the resident boundary change the aggregate hand balance.
pub fn debit(
    balances: &mut Balances,
    owner: TokenId,
    hand: &mut Stock,
    target: &mut Stock,
    amount: Stock,
) -> bool {
    let Some(stock) = balances.get_mut(&owner) else {
        return false;
    };
    if !move_stock(stock, target, amount) {
        return false;
    }
    for i in 0..2 {
        hand[i] -= amount[i];
    }
    true
}

pub fn refund(source: &mut Stock, account: &mut Stock, hand: &mut Stock, amount: Stock) {
    assert!(move_stock(source, account, amount));
    for i in 0..2 {
        hand[i] += amount[i];
    }
}

impl assets::Assets {
    pub(crate) fn credit_harvest(&mut self, who: TokenId, kind: usize, amount: u64) {
        self.inventory.entry(who).or_default()[kind] += amount;
        self.hand[kind] += amount;
        self.extracted[kind] += amount;
        self.harvests += 1;
    }
}
impl State {
    pub fn supply_rows(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        let a = &self.assets;
        [WOOD, ORE]
            .into_iter()
            .enumerate()
            .map(|(i, total)| {
                // Includes in-flight deliveries. Subtract World.unallocated at the same block.
                let pool = total - self.issued.1[i];
                let ground = total - pool - a.extracted[i];
                (
                    i as u8,
                    total,
                    pool,
                    ground,
                    a.hand[i],
                    a.escrow[i],
                    a.installed[i],
                    a.spent[i],
                )
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_debits_leave_both_resources_and_totals_untouched() {
        let mut balances = Balances::from([(7, [5, 2])]);
        let mut hand = [5, 2];
        let mut escrow = [0, 0];
        for (owner, amount) in [(8, [1, 1]), (7, [1, 3])] {
            assert!(!debit(&mut balances, owner, &mut hand, &mut escrow, amount));
        }
        assert_eq!(balances.len(), 1);
        assert_eq!(balances[&7], [5, 2]);
        assert_eq!(hand, [5, 2]);
        assert_eq!(escrow, [0, 0]);
        assert!(debit(&mut balances, 7, &mut hand, &mut escrow, [2, 1]));
        assert_eq!(hand, [3, 1]);
        assert_eq!(escrow, [2, 1]);
        refund(
            &mut escrow,
            balances.get_mut(&7).unwrap(),
            &mut hand,
            [2, 1],
        );
        assert_eq!((balances[&7], hand, escrow), ([5, 2], [5, 2], [0, 0]));
    }
}
