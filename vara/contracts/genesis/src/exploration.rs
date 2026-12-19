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
        let mut cells: Vec<_> = ids.into_iter().filter(|id| self.eligible(*id)).collect();
        cells.sort_unstable();
        cells.dedup();
        cells
    }

    // Every plot in a round samples the same pre-round neighbors.
    fn reveal(&self, id: Id, owner: TokenId, noise: [u8; 32]) -> Plot {
        let mut heights = Vec::new();
        for n in neighbors(id) {
            if let Some(p) = self.plots.get(&n) {
                heights.push(p.elevation)
            }
        }
        let low = *heights.iter().min().unwrap();
        let high = *heights.iter().max().unwrap();
        let average = heights.iter().map(|h| *h as i32).sum::<i32>() / heights.len() as i32;
        let (x, z) = coords(id).unwrap();
        // The northern ridge carries more ore, southern lowlands tend towards sea.
        let ridge = z >= 3 && x.abs() <= 6;
        let step = match noise[0] as i16 + if ridge { 30 } else { 0 } {
            0..=37 => -2,
            38..=97 => -1,
            98..=181 => 0,
            182..=239 => 1,
            _ => 2,
        };
        let elevation = ((average + step) as i8)
            .clamp(-3, 4)
            .clamp((high - 2).min(low + 2), (low + 2).max(high - 2));
        let sale = elevation > 0 && noise[1] >= 36;
        let wood = if elevation <= 0 {
            0
        } else {
            (noise[2] as u32 % 11 + 1) * if elevation <= 2 { 3 } else { 1 }
        };
        let ore = (noise[3] as u32 % 8) * if ridge || elevation >= 3 { 4 } else { 1 };
        Plot {
            initial: [wood, ore],
            prepared: false,
            discoverer: owner,
            owner: 0,
            until: 0,
            sale,
            elevation,
            wood,
            ore,
            round: self.round,
        }
    }

    pub fn settle(
        &mut self,
        seed: [u8; 32],
        source_height: u32,
        now: u32,
    ) -> (u128, Vec<(TokenId, u128)>) {
        let mut entrants = BTreeMap::<Id, Vec<TokenId>>::new();
        for (&owner, ids) in &self.pending {
            for id in ids {
                entrants.entry(*id).or_default().push(owner)
            }
        }
        let mut charges = BTreeMap::<TokenId, u128>::new();
        let mut results = Vec::new();
        let mut entrants: Vec<_> = entrants.into_iter().collect();
        let remaining = CAP - self.grid.revealed;
        if remaining < entrants.len() as u64 {
            // Resolve the last slots by round randomness, not by coordinate order.
            entrants.sort_by_cached_key(|(id, _)| {
                Blake2s256::digest((2u8, seed, self.round, id).encode())
            });
            entrants.truncate(remaining as usize);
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
            let mut plot = self.reveal(id, winner, digest(1));
            if plot.sale {
                plot.until = now.saturating_add(PRIORITY);
            }
            plot.wood = (plot.wood as u64).min(self.wood) as u32;
            plot.ore = (plot.ore as u64).min(self.ore) as u32;
            self.wood -= plot.wood as u64;
            self.ore -= plot.ore as u64;
            *charges.entry(winner).or_default() += FEE;
            plot.initial = [plot.wood, plot.ore];
            self.grid.record(id);
            self.habitable += is_plain(plot.elevation) as u64;
            results.push((id, plot));
        }
        self.plots.extend(results);
        self.evidence.insert(self.round, (seed, source_height));
        let mut refunds = Vec::new();
        let mut revenue = 0;
        for (owner, ids) in mem::take(&mut self.pending) {
            let paid = charges.get(&owner).copied().unwrap_or(0);
            revenue += paid;
            refunds.push((owner, FEE * ids.len() as u128 - paid));
            self.resolve(owner, &ids, paid, false);
            self.last.insert(owner, (self.round, ids, paid));
        }
        self.burn += revenue;
        self.round += 1;
        self.deadline = 0;
        (revenue, refunds)
    }
}
