use crate::*;

pub struct Estate<'a>(pub &'a Land);
#[service]
impl Estate<'_> {
    #[export]
    pub fn inventory(&self, token: u64) -> (u64, u64, u64) {
        let s = self.0.state.borrow();
        let [wood, ore] = s.inventory.get(&token).copied().unwrap_or_default();
        (s.harvests, wood, ore)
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
    pub fn title(&self, plot: Point) -> Option<(i8, u8, u64, u64, u64, u8, u64, u64, u64)> {
        let s = self.0.state.borrow();
        let id = to_key(plot);
        let p = s.plot(id)?;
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
            s.originals.get(&id)?.1,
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
        (s.originals.len() as u64, s.sales, s.prepared, s.delivered)
    }
    #[export]
    pub fn page(&self, plots: Vec<Point>) -> Vec<Option<(u64, u64, u32, u32, bool)>> {
        if plots.len() > 256 {
            return vec![];
        }
        let s = self.0.state.borrow();
        plots
            .into_iter()
            .map(|p| {
                s.plot(to_key(p))
                    .map(|p| (p.owner, p.rights.revision, p.wood, p.ore, p.prepared))
            })
            .collect()
    }
}
