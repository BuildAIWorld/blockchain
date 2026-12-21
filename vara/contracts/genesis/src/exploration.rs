use super::*;
impl Matrix {
    pub fn eligible(&self, id: Id) -> bool {
        self.grid.active(id)
            && !self.plots.contains_key(&id)
            && neighbors(id).any(|n| self.plots.contains_key(&n))
    }
    pub fn accept(&self, owner: TokenId, round: u32, now: u32, ids: Vec<Id>) -> Vec<Id> {
        if round != self.round
            || (self.deadline != 0 && now >= self.deadline)
            || self.pending.len() >= MAX_PLAYERS
            || self.pending.contains_key(&owner)
            || ids.len() > MAX_BATCH
        {
            return vec![];
        }
        let mut cells = Vec::new();
        for id in ids {
            if let Err(index) = cells.binary_search(&id) {
                if self.eligible(id) {
                    cells.insert(index, id);
                }
            }
        }
        cells
    }

    // Anyone can close a timed-out round. Settle only exploration funds and
    // keep the signed arrival even if the resident has already moved again.
    pub(super) fn expire_round(&mut self, round: u32, now: u32) -> Option<Vec<Key>> {
        if self.round != round
            || self.deadline == 0
            || now < self.deadline + self.round_rules().window
        {
            return None;
        }
        self.seal_round(now, None);
        let mut keys = Vec::with_capacity(self.pending.len());
        for (who, ids) in mem::take(&mut self.pending) {
            keys.push((self.people.serials[&who], self.registrations[&who]));
            self.resolve(who, &ids, 0, true);
            self.last.insert(who, (round, ids, 0));
        }
        self.round += 1;
        self.deadline = 0;
        Some(keys)
    }

    pub fn settle(
        &mut self,
        seed: [u8; 32],
        source_height: u32,
        now: u32,
    ) -> (u128, Vec<(TokenId, u128)>) {
        let terms = self.round_rules();
        let mut entrants = BTreeMap::<Id, Vec<TokenId>>::new();
        for (&owner, ids) in &self.pending {
            for id in ids {
                entrants.entry(*id).or_default().push(owner)
            }
        }
        let mut charges = BTreeMap::<TokenId, u128>::new();
        // A lottery over all cells could strand a distant cell in the last
        // round. Draw only from the connected frontier, growing it after
        // each award. Issuance still consumes stocks in canonical ID order.
        let remaining = CAP - self.grid.revealed;
        if remaining < entrants.len() as u64 {
            let mut ranked = Vec::new();
            for &id in entrants.keys() {
                let rank = (Blake2s256::digest((2u8, seed, self.round, id).encode()), id);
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
                entrants.remove(&id);
            }
        }
        for (id, players) in entrants {
            let digest = |domain: u8| -> [u8; 32] {
                Blake2s256::digest((domain, seed, self.round, id).encode()).into()
            };
            // At most eight candidates. Reject the uneven tail rather than biasing a slot.
            let n = players.len();
            let mut draw = digest(0);
            let winner = loop {
                if let Some(v) = draw.iter().map(|v| *v as usize).find(|v| *v < 256 / n * n) {
                    break players[v % n];
                }
                draw = Blake2s256::digest(draw).into();
            };
            let mut plot = self.reveal(id, winner, digest(1), self.round);
            if plot.sale {
                plot.until = now.saturating_add(terms.priority);
            }
            *charges.entry(winner).or_default() += terms.explore;
            assert!(self.plots.insert(id, plot).is_none());
        }
        self.seal_round(now, Some((seed, source_height)));
        let mut refunds = Vec::new();
        let mut revenue = 0;
        for (owner, ids) in mem::take(&mut self.pending) {
            let paid = charges.get(&owner).copied().unwrap_or(0);
            revenue += paid;
            refunds.push((owner, terms.explore * ids.len() as u128 - paid));
            self.resolve(owner, &ids, paid, false);
            self.last.insert(owner, (self.round, ids, paid));
        }
        self.burn += revenue;
        self.round += 1;
        self.deadline = 0;
        (revenue, refunds)
    }
}
