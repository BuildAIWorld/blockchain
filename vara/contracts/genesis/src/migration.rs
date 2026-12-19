use super::*;

// Constructor-only import for a DEV schema-3 world that has no economic activity.
// No privileged mint path is exposed on a running world.
type Snapshot = (
    ActorId,
    ActorId,
    u32,
    Vec<Id>,
    Vec<(Id, i8, u32, u32)>,
    Vec<(ActorId, residents::Record)>,
);
impl Matrix {
    pub fn from_dev_snapshot(bytes: &[u8]) -> Self {
        let mut input = bytes;
        let (source, birth, seed, centers, tiles, records) =
            Snapshot::decode(&mut input).expect("snapshot");
        assert!(input.is_empty() && source != ActorId::zero() && birth != ActorId::zero());
        assert_eq!(centers.len(), 12);
        assert_eq!(tiles.len(), 108);
        assert!(records.len() <= 64);
        let mut s = Self {
            grid: Grid::new(seed),
            centers,
            ..Default::default()
        };
        for (id, elevation, wood, ore) in tiles {
            assert!(
                id < 65536
                    && (1..=3).contains(&elevation)
                    && (4..=23).contains(&wood)
                    && (1..=8).contains(&ore)
            );
            assert!(!s.plots.contains_key(&id));
            s.grid.record(id);
            s.habitable += is_plain(elevation) as u64;
            s.wood -= wood as u64;
            s.ore -= ore as u64;
            s.plots.insert(
                id,
                Plot {
                    initial: [wood, ore],
                    prepared: false,
                    owner: 0,
                    until: 0,
                    discoverer: 0,
                    sale: true,
                    elevation,
                    wood,
                    ore,
                    round: 0,
                },
            );
        }
        for c in &s.centers {
            assert!(s.plots.contains_key(c));
        }
        s.people.legacy = Some((source, birth, records.len() as u64));
        for (who, record) in records {
            assert!(who != ActorId::zero() && !s.people.minted.contains_key(&who));
            assert_eq!(record.0, s.people.records.len() as u64 + 1);
            assert!(is_plain(s.plots[&record.1].elevation));
            s.mint(who, record);
        }
        s
    }
}
