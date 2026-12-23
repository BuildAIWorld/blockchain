// Optional, code-pinned service for fresh worlds. No token balances or delegated writes.
use crate::*;

type Region = (i32, i32);
type Person = (u64, Id, u64, u32, String, u32, u8);

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Districts {
    version: u64,
    zones: Vec<(Region, u64, Vec<u64>)>,
}
fn zone(plot: Id) -> Region {
    let (x, z) = coords(plot).expect("revealed");
    (x.div_euclid(64), z.div_euclid(64))
}
impl Districts {
    pub fn place(&mut self, token: u64, from: Option<Id>, to: Id) {
        self.version = self.version.checked_add(1).expect("version");
        if let Some(plot) = from {
            let i = self
                .zones
                .binary_search_by_key(&zone(plot), |a| a.0)
                .unwrap();
            let (_, v, members) = &mut self.zones[i];
            let j = members.binary_search(&token).unwrap();
            members.remove(j);
            *v = self.version;
            if members.is_empty() {
                self.zones.remove(i);
            }
        }
        let key = zone(to);
        let i = self
            .zones
            .binary_search_by_key(&key, |a| a.0)
            .unwrap_or_else(|i| {
                self.zones.insert(i, (key, 0, Vec::new()));
                i
            });
        let (_, v, members) = &mut self.zones[i];
        members.insert(members.binary_search(&token).unwrap_err(), token);
        *v = self.version;
    }
}

impl Matrix {
    fn present(
        &self,
        who: ActorId,
        token: u64,
        epoch: u64,
        plot: Id,
        revision: u64,
        now: u32,
    ) -> bool {
        self.authorized(
            who,
            (protocol::RESIDENT, token),
            (epoch, self.rules.at(now).id),
            mobility::MOVE,
            now,
        ) && self.travel.position(token).map(|p| (p.0, p.1)) == Some((plot, revision))
    }
}
pub struct Neighborhood<'a>(pub(crate) &'a Genesis);
#[service]
impl Neighborhood<'_> {
    #[export]
    pub fn activity(&self) -> u64 {
        self.0.state.borrow().travel.neighborhood.version
    }
    #[export]
    pub fn district(
        &self,
        x: i32,
        z: i32,
        after: u64,
    ) -> (u64, u64, Vec<(u64, u64, u64, u32, String, u32, u8)>) {
        let s = self.0.state.borrow();
        let zones = &s.travel.neighborhood.zones;
        let Ok(i) = zones.binary_search_by_key(&(x, z), |a| a.0) else {
            return (0, 0, Vec::new());
        };
        let (_, v, members) = &zones[i];
        let people: Vec<Person> = members[members.partition_point(|value| *value <= after)..]
            .iter()
            .take(32)
            .map(|&id| {
                let (plot, rev, at, _) = s.travel.position(id).expect("position");
                let (_, r, _) = s.people.records.get(&id).expect("resident");
                (id, plot, rev, at, r.5.clone(), r.6, r.7)
            })
            .collect();
        (*v, members.len() as u64, people)
    }
    #[export]
    pub fn presence(
        &self,
        who: ActorId,
        token: u64,
        epoch: u64,
        plot: u64,
        revision: u64,
    ) -> Option<(u32, u64)> {
        require_zero_value();
        let now = exec::block_height();
        (self.0.binding.active(binding::SCOPE)
            && self
                .0
                .state
                .borrow()
                .present(who, token, epoch, plot, revision, now))
        .then(|| (now, exec::block_timestamp()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn presence_is_one_read_of_controller_epoch_plot_and_revision() {
        let mut s = Matrix::create([7; 32]);
        let tile = s.centers[0];
        let a = ActorId::new([1; 32]);
        assert!(s.enroll(
            a,
            1,
            (0, tile, 1, 2, MessageId::zero(), String::from("旅人"), 1, 0)
        ));
        assert!(s.present(a, 1, 1, tile, 0, 2));
        assert!(!s.present(ActorId::new([2; 32]), 1, 1, tile, 0, 2));
        assert!(!s.present(a, 1, 2, tile, 0, 2));
        assert!(!s.present(a, 1, 1, tile + 1, 0, 2));
        assert!(!s.present(a, 1, 1, tile, 1, 2));
    }
    #[test]
    fn district_moves_without_duplicate_occupants() {
        let mut n = Districts::default();
        let a = id(-1, -1);
        let b = id(1, 1);
        n.place(1, None, a);
        n.place(2, None, a);
        n.place(1, Some(a), b);
        assert_eq!(n.zones[0].2.len(), 1);
        assert!(n.zones[1].2.contains(&1));
    }
}
