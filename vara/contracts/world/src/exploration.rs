use crate::*;
use stdiff::{Domain, Draw};

fn discoverer(draw: &mut Draw, key: CoordinateKey, players: &[TokenId]) -> TokenId {
    if let [only] = players {
        return *only;
    }
    // Reject the uneven tail for competing claims.
    let n = players.len();
    let mut bytes = draw.at(key);
    loop {
        if let Some(v) = bytes
            .iter()
            .map(|&v| usize::from(v))
            .find(|&v| v < 256 / n * n)
        {
            return players[v % n];
        }
        bytes = Blake2s256::digest(bytes).into();
    }
}

impl Geography {
    pub fn eligible(&self, id: CoordinateKey) -> bool {
        self.grid.active(id)
            && !self.plots.contains_key(&id)
            && neighbors(id).any(|n| self.plots.contains_key(&n))
    }
    // Anyone can close a timed-out round. Settle only exploration funds and
    // keep the signed arrival even if the resident has already moved again.
    pub(crate) fn expire_round(&mut self, round: u32, now: u32) -> Option<Vec<Key>> {
        if round == 0
            || self.round != round
            || self.deadline == 0
            || now < self.deadline + self.round_rules().window
        {
            return None;
        }
        self.seal_round(now, None);
        let mut keys = Vec::with_capacity(self.pending.len());
        for (who, ids) in mem::take(&mut self.pending.0) {
            keys.push(self.registrations[&who]);
            self.resolve(who, ids.len(), Vec::new(), 0, true);
            self.set_survey(who, (round, ids, 0));
        }
        self.round += 1;
        self.deadline = 0;
        Some(keys)
    }

    #[cfg(test)]
    pub fn settle(&mut self, seed: [u8; 32], source_height: u32, now: u32) -> u128 {
        self.settle_with_terrain(seed, seed, source_height, now)
    }

    pub fn settle_with_terrain(
        &mut self,
        seed: [u8; 32],
        terrain_seed: [u8; 32],
        source_height: u32,
        now: u32,
    ) -> u128 {
        let terms = self.round_rules();
        // Bounded by the locked round capacity. Keep the canonical order without
        // allocating a tree for each draw.
        let mut entrants = Vec::<(CoordinateKey, Vec<TokenId>)>::new();
        for &(owner, ref ids) in &self.pending.0 {
            for id in ids {
                let i = entrants
                    .binary_search_by_key(id, |p| p.0)
                    .unwrap_or_else(|i| {
                        entrants.insert(i, (*id, Vec::new()));
                        i
                    });
                entrants[i].1.push(owner);
            }
        }
        // A lottery over all cells could strand a distant cell in the last
        // round. Draw only from the connected frontier, growing it after
        // each award. Issuance still consumes stocks in canonical coordinate order.
        let remaining = CAP - self.grid.revealed;
        if remaining < entrants.len() as u64 {
            let mut ranked = Vec::with_capacity(entrants.len());
            let mut capacity = Draw::new(Domain::Capacity, seed);
            for &(id, _) in &entrants {
                let rank = (capacity.at(id), id);
                let index = ranked.partition_point(|(other, _)| other < &rank);
                ranked.insert(index, (rank, self.eligible(id)));
            }
            for _ in 0..remaining {
                let Some(index) = ranked.iter().position(|(_, open)| *open) else {
                    break;
                };
                let ((_, id), _) = ranked.remove(index);
                for next in neighbors(id) {
                    if let Some((_, open)) = ranked.iter_mut().find(|((_, p), _)| *p == next) {
                        *open = true;
                    }
                }
            }
            for ((_, id), _) in ranked {
                entrants.retain(|p| p.0 != id);
            }
        }
        let terrain = Draw::new(Domain::Terrain, terrain_seed).field(entrants.iter().map(|p| p.0));
        self.extend(entrants.iter().map(|p| p.0).zip(terrain.iter().copied()));
        let mut draw = Draw::new(Domain::Discoverer, seed);
        for ((id, players), noise) in entrants.iter().zip(terrain) {
            let id = *id;
            let winner = discoverer(&mut draw, id, players);
            let mut plot = self.issue(id, winner, noise, self.round);
            plot.until = land_policy::deadline(now, terms.priority);
            assert!(self.plots.insert(id, plot).is_none());
        }
        self.seal_round(now, Some((seed, source_height)));
        let mut revenue = 0;
        for (owner, ids) in mem::take(&mut self.pending.0) {
            // Count only this order's awards, preserving its original click order.
            let won: Vec<_> = ids
                .iter()
                .copied()
                .filter(|id| {
                    self.plots
                        .get(id)
                        .is_some_and(|p| p.discoverer == owner && p.round == self.round)
                })
                .collect();
            let paid = won.len() as u128 * terms.explore;
            revenue += paid;
            self.resolve(owner, ids.len(), won, paid, false);
            self.set_survey(owner, (self.round, ids, paid));
        }
        self.burn += rules::split(revenue, terms.explore_burn_bps).0;
        self.round += 1;
        self.deadline = 0;
        revenue
    }

    fn resolve(
        &mut self,
        who: TokenId,
        count: usize,
        won: Vec<CoordinateKey>,
        paid: u128,
        expired: bool,
    ) {
        if let Some(key) = self.registrations.remove(&who) {
            let receipt = self.receipts.get_mut(&key).expect("registration receipt");
            let unit = self
                .rules
                .get(receipt.6)
                .expect("registration version")
                .explore;
            receipt.1 = if expired { 3 } else { 2 };
            receipt.2 = self.round;
            receipt.3 = won;
            receipt.4 += paid;
            receipt.5 = unit * count as u128 - paid;
        }
    }
}
