// Optional, code-pinned service for fresh worlds. No token balances or delegated writes.
use crate::*;

type Region = (i32, i32);
type Person = (u64, Point, u64, u32, String, u32, u8);

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Districts {
    version: u64,
    zones: Vec<(Region, u64, Vec<u64>)>,
}
fn zone(plot: CoordinateKey) -> Region {
    let (x, z) = coords(plot).expect("revealed");
    (x.div_euclid(64), z.div_euclid(64))
}
impl Districts {
    pub fn place(&mut self, token: u64, from: Option<CoordinateKey>, to: CoordinateKey) {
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

pub struct Neighborhood<'a>(pub(crate) &'a World);
#[service]
impl Neighborhood<'_> {
    #[export]
    pub fn activity(&self) -> u64 {
        self.0.state.borrow().travel.neighborhood.version
    }
    #[export]
    pub async fn district(
        &self,
        x: i32,
        y: i32,
        after: u64,
    ) -> (u64, u64, Vec<(u64, Point, u64, u32, String, u32, u8)>) {
        let (version, total, ids, epoch) = {
            let s = self.0.state.borrow();
            let n = &s.travel.neighborhood;
            let Ok(i) = n.zones.binary_search_by_key(&(x, y), |a| a.0) else {
                return (0, 0, vec![]);
            };
            let (_, v, members) = &n.zones[i];
            let start = members.partition_point(|value| *value <= after);
            (
                *v,
                members.len() as u64,
                members[start..(start + 32).min(members.len())].to_vec(),
                n.version,
            )
        };
        let mut people: Vec<Person> = Vec::new();
        for id in ids {
            let l = self
                .0
                .location(id)
                .await
                .expect("district unavailable")
                .expect("resident");
            let r = l.appearance;
            people.push((id, to_point(l.plot), l.revision, l.updated, r.0, r.1, r.2));
        }
        assert_eq!(epoch, self.0.state.borrow().travel.neighborhood.version);
        (version, total, people)
    }

    // A move away and back changes the monotonic revision. Matching both
    // snapshots proves the position at the intervening controller check.
    #[export]
    pub async fn presence(
        &mut self,
        who: ActorId,
        token: u64,
        epoch: u64,
        plot: CoordinateKey,
        revision: u64,
    ) -> Option<(u32, u64)> {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active() || !b.manifest.matches(manifest::MESSAGE, msg::source()) {
            return None;
        }
        let here = |l: mobility::Location| {
            self.0
                .state
                .borrow()
                .lifecycle
                .permits(mobility::MOVE, exec::block_height())
                && l.plot == plot
                && l.revision == revision
        };
        if !here(self.0.location(token).await??) {
            return None;
        }
        let proof: Option<(u32, u64)> = calls::ask(
            b.manifest.peers[manifest::RESIDENT],
            WITNESS,
            6,
            (who, token, epoch),
        )
        .await?;
        here(self.0.location(token).await??).then_some(proof?)
    }
}
const WITNESS: [u8; 16] = 0x474d0110b90bf91ba434a1d302000000u128.to_be_bytes();
