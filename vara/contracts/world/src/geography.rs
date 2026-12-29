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
pub struct Geography {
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
    pub samples: BTreeMap<u32, sampling::Record>,
    pub pending: BTreeMap<u64, Vec<CoordinateKey>>,
    pub registrations: BTreeMap<u64, Key>,
    pub last: Store<u64, (u32, Vec<CoordinateKey>, u128)>,
    pub burn: u128,
    pub placements: Store<Key, placement::Stage>,
    pub visits: visit::Visits,
    pub travel: mobility::Travel,
    pub atlas: atlas::Atlas,
    pub springs: [u8; 12],
    pub grid: Grid,
    pub habitable: u64,
    pub centers: Vec<CoordinateKey>,
    pub vertices: vertices::Field,
    pub plots: BTreeMap<CoordinateKey, Plot>,
    pub wood: u64,
    pub ore: u64,
}
impl Default for Geography {
    fn default() -> Self {
        Self {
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
            last: Default::default(),
            burn: Default::default(),
            placements: Default::default(),
            visits: Default::default(),
            travel: Default::default(),
            atlas: Default::default(),
            springs: [0; 12],
            grid: Grid::new(),
            habitable: 0,
            centers: vec![],
            vertices: Default::default(),
            plots: Default::default(),
            wood: WOOD,
            ore: ORE,
        }
    }
}
impl Geography {
    pub(crate) fn cell_row(
        &self,
        id: CoordinateKey,
        p: &Plot,
    ) -> (u64, u64, i8, u32, u32, [u32; 2], u8) {
        (
            id,
            p.discoverer,
            p.elevation,
            p.until,
            p.round,
            p.initial,
            neighbors(id).enumerate().fold(0u8, |bits, (i, n)| {
                bits | ((self.grid.active(n) as u8) << i)
            }),
        )
    }

    pub fn create(seed: [u8; 32]) -> Self {
        let mut world = Self::default();
        // One origin per sector. Bounded jitter keeps even closest neighbours 52 cells apart.
        for i in 0..12 {
            let x = (i as u32 % 4) * 64 + 26 + seed[2 * i] as u32 % 13;
            let z = (2 * (i as u32 / 4) + 1) * SIDE / 6 - 6 + seed[2 * i + 1] as u32 % 13;
            let c = id(x as i32 - 128, z as i32 - 128);
            world.centers.push(c);
        }

        for i in 0..world.centers.len() {
            let (x, z) = coords(world.centers[i]).unwrap();
            for id in (z - 1..=z + 1).flat_map(|b| (x - 1..=x + 1).map(move |a| id(a, b))) {
                let noise = Blake2s256::digest((seed, id).encode());
                world.origin_corners(id, noise.as_ref());
                let plot = world.issue(id, 0, noise.into(), 0);
                world.plots.insert(id, plot);
            }
        }
        world
    }
}

pub struct GeographyView<'a>(pub(crate) &'a World);
#[service]
impl GeographyView<'_> {
    #[export]
    pub fn territory(&self) -> (u32, u64, u64, u64, Vec<Point>) {
        let s = self.0.state.borrow();
        (
            s.grid.side,
            CAP,
            s.grid.revealed,
            s.habitable,
            to_points(&s.centers),
        )
    }
    #[export]
    pub fn page(&self, start: Point) -> Vec<(Point, u64, i8, u32, u32, [u32; 2], u8)> {
        let s = self.0.state.borrow();
        s.plots
            .range(to_key(start)..)
            .take(256)
            .map(|(&id, p)| {
                let (_, a, b, c, d, e, f) = s.cell_row(id, p);
                (to_point(id), a, b, c, d, e, f)
            })
            .collect()
    }
    #[export]
    pub fn unallocated(&self) -> [u64; 2] {
        let s = self.0.state.borrow();
        [s.wood, s.ore]
    }
}
