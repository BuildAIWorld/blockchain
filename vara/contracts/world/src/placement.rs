use crate::*;
use manifest::RESIDENT;
pub type Appearance = (String, u32, u8);
pub enum Stage {
    Reserved(CoordinateKey, u8, Appearance),
    Cancelled,
    Delivered(u64, u32),
}
impl Geography {
    fn reserve(&mut self, key: Key, plot: CoordinateKey, appearance: Appearance) -> Option<u8> {
        if let Some(old) = self.placements.get(&key) {
            return match old {
                Stage::Reserved(id, region, a) if *id == plot && *a == appearance => Some(*region),
                _ => None,
            };
        }
        if self.round == 0 || !self.plots.contains_key(&plot) {
            return None;
        }
        let (x, z) = coords(plot)?;
        let region = self
            .centers
            .iter()
            .enumerate()
            .min_by_key(|(_, c)| {
                let (a, b) = coords(**c).unwrap();
                x.abs_diff(a) + z.abs_diff(b)
            })?
            .0 as u8;
        self.placements
            .insert(key, Stage::Reserved(plot, region, appearance));
        Some(region)
    }
    fn deliver(&mut self, key: Key, decision: Option<(u64, u32)>) -> bool {
        if let Some(Stage::Delivered(id, at)) = self.placements.get(&key) {
            return decision == Some((*id, *at));
        }
        let Some((id, at)) = decision else {
            self.placements.insert(key, Stage::Cancelled);
            return true;
        };
        if id == 0 || at == 0 || self.travel.position(id).is_some() {
            return false;
        }
        let Some(Stage::Reserved(plot, _, a)) = self.placements.get(&key) else {
            return false;
        };
        self.travel.birth(id, *plot, at);
        self.travel.residents.get_mut(&id).unwrap().appearance = a.clone();
        self.placements.insert(key, Stage::Delivered(id, at));
        true
    }
}
pub struct Placement<'a>(pub(crate) &'a World);
impl Placement<'_> {
    fn resident(&self) -> bool {
        assert_eq!(msg::value(), 0);
        self.0.binding.active() && self.0.binding.manifest.matches(RESIDENT, msg::source())
    }
}
#[service]
impl Placement<'_> {
    #[export]
    pub async fn prepare(
        &mut self,
        key: Key,
        plot: CoordinateKey,
        appearance: Appearance,
    ) -> Option<u8> {
        if !self.resident() {
            return None;
        }
        let rows = self.0.load(vec![plot]).await?;
        let mut s = self.0.state.borrow_mut();
        s.restore(rows);
        let result = s.reserve(key, plot, appearance);
        s.release_read();
        result
    }
    #[export]
    pub async fn decide(&mut self, key: Key, decision: Option<(u64, u32)>) -> bool {
        if !self.resident() {
            return false;
        }
        if let Some((id, at)) = decision {
            let occupied = self
                .0
                .location(id)
                .await
                .expect("position unavailable")
                .is_some();
            let mut s = self.0.state.borrow_mut();
            if let Some(Stage::Delivered(old, h)) = s.placements.get(&key) {
                return (*old, *h) == (id, at);
            }
            if occupied || !s.room() || !s.deliver(key, decision) {
                return false;
            }
            s.send_position(id);
            return true;
        }
        self.0.state.borrow_mut().deliver(key, decision)
    }
    #[export]
    pub fn status(&self, key: Key) -> (u8, u64) {
        match self.0.state.borrow().placements.get(&key) {
            None => (0, 0),
            Some(Stage::Reserved(..)) => (1, 0),
            Some(Stage::Delivered(id, _)) => (2, *id),
            Some(Stage::Cancelled) => (3, 0),
        }
    }
}
#[test]
fn positions_follow_commit_even_out_of_order() {
    let mut s = Geography::create([9; 32]);
    let plot = s.centers[0];
    let k = |n| (ActorId::new([1; 32]), n);
    let a = || ("River".into(), 1, 0);
    assert!(s.deliver(k(1), None));
    assert_eq!(s.reserve(k(1), plot, a()), None);
    assert_eq!(s.reserve(k(2), plot + 2, a()), None);
    for i in 2..=3 {
        assert_eq!(s.reserve(k(i), plot, a()), Some(0));
    }
    assert!(s.travel.position(1).is_none());
    for i in [2, 1] {
        let key = k(i as u128 + 1);
        for _ in 0..2 {
            assert!(s.deliver(key, Some((i, 4))))
        }
        assert!(!s.deliver(key, None));
        assert!(!s.deliver(key, Some((i, 5))));
        assert_eq!(s.travel.position(i), Some((plot, 0, 4, None)));
    }
}

#[test]
fn birth_requires_reveal_and_open_world_but_never_filters_terrain() {
    let mut classes = [false; 7];
    let mut all_water = false;
    let appearance = || ("River".into(), 1, 0);
    for seed in 0..=255 {
        let mut s = Geography::unopened(&[(0, 0)]);
        s.generate([seed; 32]);
        let key = (ActorId::new([1; 32]), 1);
        assert_eq!(s.reserve(key, id(0, 0), appearance()), None);
        s.round = 1;
        assert_eq!(s.reserve(key, id(2, 0), appearance()), None);
        assert_eq!(s.reserve(key, u64::MAX, appearance()), None);
        let plots: Vec<_> = s.plots.iter().map(|(&k, p)| (k, p.elevation)).collect();
        all_water |= plots.iter().all(|(_, class)| *class <= 0);
        for (n, (site, class)) in plots.into_iter().enumerate() {
            classes[(class + 2) as usize] = true;
            let token = n as u64 + 1;
            let key = (key.0, u128::from(token));
            assert_eq!(s.reserve(key, site, appearance()), Some(0));
            assert_eq!(s.reserve(key, site, appearance()), Some(0));
            assert!(s.deliver(key, Some((token, 4))));
            assert_eq!(s.travel.position(token), Some((site, 0, 4, None)));
        }
        assert_eq!(s.grid.revealed, 9);
    }
    assert!(all_water);
    assert!(classes.into_iter().all(|seen| seen), "{classes:?}");
}
