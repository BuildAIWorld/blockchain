use crate::*;
#[derive(Clone, Debug, PartialEq, Encode)]
#[codec(crate=scale_codec)]
pub struct Plot {
    pub(crate) surface: terrain::Surface,
    pub habitat: (u8, u8, i16), // connected river edges, tree family, moisture
    pub flow: generation::Flow,
    pub initial: [u32; 2],
    pub until: u32,
    pub discoverer: u64,
    pub elevation: i8,
    pub round: u32,
}
// Bounded by the participant limit. Keep the same ascending token order
// for settlement, the draw transcript and SCALE without two specialized trees.
#[derive(Default, Encode)]
#[codec(crate=scale_codec)]
pub struct RoundRows<V>(pub Vec<(u64, V)>);
impl<V> RoundRows<V> {
    fn find(&self, t: &u64) -> Result<usize, usize> {
        self.0.binary_search_by_key(t, |p| p.0)
    }
    pub fn get(&self, t: &u64) -> Option<&V> {
        Some(&self.0[self.find(t).ok()?].1)
    }
    pub fn contains_key(&self, t: &u64) -> bool {
        self.find(t).is_ok()
    }
    pub fn insert(&mut self, t: u64, v: V) {
        match self.find(&t) {
            Ok(i) => self.0[i].1 = v,
            Err(i) => self.0.insert(i, (t, v)),
        }
    }
    pub fn remove(&mut self, t: &u64) -> Option<V> {
        Some(self.0.remove(self.find(t).ok()?).1)
    }
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.0.iter().map(|p| &p.1)
    }
    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}
impl<V> core::ops::Index<&u64> for RoundRows<V> {
    type Output = V;
    fn index(&self, t: &u64) -> &V {
        self.get(t).unwrap()
    }
}

pub struct Geography {
    pub(crate) archive: archive::Directory,
    pub(crate) regions: partitions::Directory,
    pub inflight: Store<Key, action::Request>,
    pub funds: funds::Funds,
    pub receipts: Store<Key, Receipt>,
    pub rules: rules::Ledger,
    pub capacities: Vec<capacity::Record>,
    pub round_capacity: u32,
    pub lifecycle: lifecycle::Lifecycle,
    pub round: u32,
    pub deadline: u32,
    pub round_version: u32,
    pub samples: Vec<(u32, sampling::Record)>,
    pub pending: RoundRows<Vec<CoordinateKey>>,
    pub registrations: RoundRows<Key>,
    pub burn: u128,
    pub placements: Store<Key, placement::Stage>,
    pub visits: visit::Visits,
    pub travel: mobility::Travel,
    pub atlas: atlas::Atlas,
    pub springs: [u8; 9],
    pub grid: Grid,
    pub centers: Vec<CoordinateKey>,
    pub vertices: vertices::Field,
    pub plots: Store<CoordinateKey, Plot>,
    pub generated: [u64; 2],
}
impl Default for Geography {
    fn default() -> Self {
        Self {
            archive: Default::default(),
            inflight: Default::default(),
            regions: Default::default(),
            funds: Default::default(),
            receipts: Default::default(),
            rules: Default::default(),
            capacities: vec![capacity::INITIAL],
            round_capacity: 1,
            lifecycle: Default::default(),
            round: 1,
            deadline: Default::default(),
            round_version: 1,
            samples: Default::default(),
            pending: Default::default(),
            registrations: Default::default(),
            burn: Default::default(),
            placements: Default::default(),
            visits: Default::default(),
            travel: Default::default(),
            atlas: Default::default(),
            springs: [0; 9],
            grid: Grid::new(),
            centers: vec![],
            vertices: Default::default(),
            plots: Default::default(),
            generated: [0; 2],
        }
    }
}
impl Geography {
    pub fn unopened(sites: &[Point]) -> Self {
        Self {
            round: 0,
            centers: sites.iter().copied().map(to_key).collect(),
            ..Self::default()
        }
    }
    pub fn generate(&mut self, seed: [u8; 32]) {
        use stdiff::{Domain, Draw};
        assert!(self.round == 0 && self.grid.revealed == 0);
        let mut slots = Draw::new(Domain::Center, seed);
        for i in 0..self.centers.len() {
            let k = self.centers[i];
            let noise = slots.at(i as u64);
            self.start_field(k, &noise);
            let p = self.issue(k, 0, noise, 0);
            self.plots.insert(k, p);
        }
        for offsets in [
            [-1, 1, -1048576, 1048576],
            [-1048577, -1048575, 1048575, 1048577],
        ] {
            let mut ring = Vec::with_capacity(self.centers.len() * 4);
            for &k in &self.centers {
                for delta in offsets {
                    ring.push(k.wrapping_add_signed(delta));
                }
            }
            ring.sort_unstable();
            let noise = Draw::new(Domain::Terrain, seed).field(ring.iter().copied());
            self.extend(ring.iter().copied().zip(noise.iter().copied()));
            for (k, r) in ring.into_iter().zip(noise) {
                let p = self.issue(k, 0, r, 0);
                self.plots.insert(k, p);
            }
        }
    }

    #[cfg(test)]
    pub fn create(seed: [u8; 32]) -> Self {
        let mut world = Self::unopened(&[
            (-96, -80),
            (-32, -80),
            (96, -80),
            (-96, 0),
            (16, 16),
            (96, 0),
            (-96, 80),
            (0, 80),
            (96, 80),
        ]);
        world.generate(seed);
        world.round = 1;
        world
    }
}

pub struct GeographyView<'a>(pub(crate) &'a World);
#[service]
impl GeographyView<'_> {
    #[export]
    pub fn territory(&self) -> (u32, u64, u64, Vec<Point>) {
        let s = self.0.state.borrow();
        (
            s.grid.side,
            CAP,
            s.grid.revealed,
            to_points(&s.centers),
        )
    }
    #[export]
    pub fn tile_region(&self, offset: u32) -> Option<(u32, u32)> {
        let s = self.0.state.borrow();
        if s.round == 0 || !s.regions.pending.is_empty() || u64::from(offset) >= s.grid.revealed {
            return None;
        }
        s.regions.locate(offset)
    }
    #[export]
    pub fn generated(&self) -> [u64; 2] {
        self.0.state.borrow().generated
    }
}
