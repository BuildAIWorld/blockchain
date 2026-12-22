// Optional, code-pinned service for fresh worlds. No token balances or delegated writes.
use crate::*;

type Region = (i32, i32);
type Person = (u64, Id, u64, u32, String, u32, u8);

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Districts {
    version: u64,
    #[cfg(not(feature = "district-index"))]
    zones: Vec<(Region, u64, Vec<u64>)>,
    #[cfg(feature = "district-index")]
    zones: Store<u64, District>,
}
fn zone(plot: Id) -> Region {
    let (x, z) = coords(plot).expect("revealed");
    (x.div_euclid(64), z.div_euclid(64))
}
#[cfg(not(feature = "district-index"))]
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

// This profile shares the existing u64 index implementation. Preserve both
// signed coordinates verbatim. Each word describes 64 consecutive serials.
#[cfg(feature = "district-index")]
fn key((x, z): Region) -> u64 {
    ((x as u32 as u64) << 32) | z as u32 as u64
}

#[cfg(feature = "district-index")]
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
struct District {
    version: u64,
    count: u64,
    words: BTreeMap<u64, u64>,
}

#[cfg(feature = "district-index")]
impl District {
    fn after(&self, cursor: u64) -> impl Iterator<Item = u64> + '_ {
        let first = cursor / 64;
        self.words.range(first..).flat_map(move |(&group, &word)| {
            let mut bits = if group == first {
                word & !(u64::MAX >> (63 - cursor % 64))
            } else {
                word
            };
            core::iter::from_fn(move || {
                if bits == 0 {
                    return None;
                }
                let id = group * 64 + u64::from(bits.trailing_zeros());
                bits &= bits - 1;
                Some(id)
            })
        })
    }
}

#[cfg(feature = "district-index")]
impl Districts {
    pub fn place(&mut self, token: u64, from: Option<Id>, to: Id) {
        self.version = self.version.checked_add(1).expect("version");
        let target = key(zone(to));
        let group = token / 64;
        let bit = 1u64 << (token % 64);
        if let Some(source) = from.map(zone).map(key) {
            let district = self.zones.get_mut(&source).expect("source district");
            let word = district.words.get_mut(&group).expect("member group");
            assert_ne!(*word & bit, 0);
            district.version = self.version;
            if source == target {
                return;
            }
            *word &= !bit;
            if *word == 0 {
                district.words.remove(&group);
            }
            district.count -= 1;
            if district.count == 0 {
                self.zones.remove(&source);
            }
        }
        if !self.zones.contains_key(&target) {
            self.zones.insert(target, District::default());
        }
        let district = self.zones.get_mut(&target).unwrap();
        let word = district.words.entry(group).or_default();
        assert_eq!(*word & bit, 0);
        *word |= bit;
        district.count += 1;
        district.version = self.version;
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
        #[cfg(not(feature = "district-index"))]
        {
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
        #[cfg(feature = "district-index")]
        {
            let Some(district) = zones.get(&key((x, z))) else {
                return (0, 0, Vec::new());
            };
            let people: Vec<Person> = district
                .after(after)
                .take(32)
                .map(|id| {
                    let (plot, rev, at, _) = s.travel.position(id).expect("position");
                    let r = s.travel.appearance.get(&id).expect("appearance");
                    (id, plot, rev, at, r.0.clone(), r.1, r.2)
                })
                .collect();
            (district.version, district.count, people)
        }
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

#[cfg(test)]
#[path = "district_tests.rs"]
mod tests;
