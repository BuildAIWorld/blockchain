use crate::*;

pub struct Estate<'a>(pub &'a Land);
#[service]
impl Estate<'_> {
    #[export]
    pub async fn inventory(&mut self, token: u64) -> (u64, u64, u64) {
        require_zero_value();
        let view = self
            .0
            .view(&[], token)
            .await
            .expect("inventory unavailable");
        let s = self.0.state.borrow();
        let [wood, ore] = view.balances.get(&token).copied().unwrap_or_default();
        (s.assets.harvests, wood, ore)
    }
    #[export]
    pub fn supply(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        self.0.state.borrow().supply_rows()
    }
    #[export]
    pub fn resources(&self) -> Vec<(u8, String, u8, String, u64, bool)> {
        vec![
            (0, "wood".into(), 1, "unit".into(), WOOD, false),
            (1, "ore".into(), 1, "unit".into(), ORE, false),
        ]
    }
    #[export]
    pub async fn title(
        &mut self,
        plot: Point,
    ) -> Option<(i8, u8, u64, u64, u64, u8, u64, u64, u64)> {
        require_zero_value();
        let id = to_key(plot);
        let class = self
            .0
            .facts(&[id])
            .await
            .expect("world unavailable")
            .get(id)?
            .1;
        let p = self
            .0
            .view(&[id], 0)
            .await
            .expect("title unavailable")
            .titles
            .get(&id)
            .copied()
            .unwrap_or_default();
        let r = &p.rights;
        let usage = if r.fixture != 0 {
            4
        } else if p.prepared {
            3
        } else if p.owner != 0 {
            2
        } else {
            1
        };
        Some((
            class,
            usage,
            p.owner,
            r.jurisdiction,
            r.user,
            r.restrictions,
            r.revision,
            r.fixture,
            r.order,
        ))
    }
    #[export]
    pub fn totals(&self) -> (u64, u64, u64, [u64; 2]) {
        let s = self.0.state.borrow();
        (s.issued.0, s.sales, s.prepared, s.issued.1)
    }
    #[export]
    pub async fn page(&mut self, plots: Vec<Point>) -> Vec<Option<(u64, u64, u32, u32, bool)>> {
        require_zero_value();
        if plots.len() > 256 {
            return vec![];
        }
        let ids: Vec<_> = plots.into_iter().map(to_key).collect();
        let facts = self.0.facts(&ids).await.expect("world unavailable");
        let s = self.0.view(&ids, 0).await.expect("ledger unavailable");
        ids.into_iter()
            .map(|id| {
                let initial = facts.get(id)?.4;
                let p = s.titles.get(&id).copied().unwrap_or_default();
                let [wood, ore] = s.ground.get(&id).copied().unwrap_or(initial);
                Some((p.owner, p.rights.revision, wood, ore, p.prepared))
            })
            .collect()
    }
    // For finalized-block reads, compose these overrides with Storage.Cells at the same hash.
    #[export]
    pub async fn overlay(
        &mut self,
        plots: Vec<Point>,
    ) -> Vec<(
        Option<(u64, bool, u64, u64, u64, u8, u64, u64)>,
        Option<[u32; 2]>,
    )> {
        if plots.len() > 256 {
            return vec![];
        }
        require_zero_value();
        let ids: Vec<_> = plots.into_iter().map(to_key).collect();
        let s = self.0.view(&ids, 0).await.expect("ledger unavailable");
        ids.into_iter()
            .map(|id| {
                (
                    s.titles.get(&id).map(|p| {
                        let r = p.rights;
                        (
                            p.owner,
                            p.prepared,
                            r.revision,
                            r.jurisdiction,
                            r.user,
                            r.restrictions,
                            r.fixture,
                            r.order,
                        )
                    }),
                    s.ground.get(&id).copied(),
                )
            })
            .collect()
    }
}
