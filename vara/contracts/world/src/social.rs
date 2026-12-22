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

pub struct Neighborhood<'a>(pub(crate) &'a World);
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
                let r = s.travel.appearance.get(&id).expect("appearance");
                (id, plot, rev, at, r.0.clone(), r.1, r.2)
            })
            .collect();
        (*v, members.len() as u64, people)
    }

    // A move away and back changes the monotonic revision. Matching both
    // snapshots proves the position at the intervening controller check.
    #[export]
    pub async fn presence(
        &mut self,
        who: ActorId,
        token: u64,
        epoch: u64,
        plot: Id,
        revision: u64,
    ) -> Option<(u32, u64)> {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active() || !b.manifest.matches(manifest::MESSAGE, msg::source()) {
            return None;
        }
        let here = || {
            let s = self.0.state.borrow();
            s.lifecycle.permits(mobility::MOVE, exec::block_height())
                && s.travel
                    .position(token)
                    .is_some_and(|(p, v, ..)| p == plot && v == revision)
        };
        if !here() {
            return None;
        }
        #[cfg(feature = "metering")]
        {
            let mut s = self.0.state.borrow_mut();
            let h = exec::block_height();
            let rule = s.rules.at(h).id;
            if s.probe.consume(who, 23, token, epoch, rule, h) {
                return Some((h, exec::block_timestamp()));
            }
        }
        let proof: Option<(u32, u64)> = calls::ask(
            b.manifest.peers[manifest::RESIDENT],
            WITNESS,
            6,
            (who, token, epoch),
        )
        .await?;
        here().then_some(proof?)
    }
}
const WITNESS: [u8; 16] = 0x474d0110b90bf91ba434a1d302000000u128.to_be_bytes();
