// Only World decides a move. A position row also carries the last completed
// survey. Its delivery version can advance without changing the movement nonce.
use crate::*;
use mobility::Location;
use vault::{POSITION, bucket, label};
const APPLY: [u8; 16] = 0x474d011022b93e82d021854900000000u128.to_be_bytes();
const READ: [u8; 16] = 0x474d011022b93e82d021854901000000u128.to_be_bytes();
const FLUSH: [u8; 16] = 0x474d01109c493eddb590d6fa00000000u128.to_be_bytes();

impl Geography {
    pub(crate) fn set_survey(&mut self, token: u64, result: (u32, Vec<u64>, u128)) {
        if let Some(l) = self.travel.residents.get_mut(&token) {
            l.version = l.version.checked_add(1).unwrap();
            l.survey = Some(result);
        }
    }
    pub(crate) fn install_position(&mut self, token: u64, row: Option<Location>) {
        if let Some(l) = row {
            self.travel.residents.insert(token, l);
        }
    }
    fn ack_position(&mut self, token: u64, version: u64) {
        if !self.registrations.contains_key(&token)
            && self
                .travel
                .residents
                .get(&token)
                .is_some_and(|l| l.version == version)
        {
            self.travel.residents.remove(&token);
            self.travel.confirmed = self.travel.confirmed.checked_add(1).unwrap();
        }
    }
    pub(crate) fn send_position(&self, token: u64) {
        if !self.registrations.contains_key(&token) && self.travel.residents.contains_key(&token) {
            let _ = msg::send_bytes_with_gas(
                exec::program_id(),
                (FLUSH, token).encode(),
                40_000_000_000,
                0,
            );
        }
    }
}
impl World {
    pub(crate) async fn location(&self, token: u64) -> Option<Option<Location>> {
        let Some(b) = bucket(POSITION, token) else {
            return Some(None);
        };
        for _ in 0..3 {
            let (actor, confirmed) = {
                let s = self.state.borrow();
                if let Some(l) = s.travel.residents.get(&token) {
                    return Some(Some(l.clone()));
                }
                let Some(&actor) = s.travel.actors.get(&b.1) else {
                    return Some(None);
                };
                (actor, s.travel.confirmed)
            };
            let rows = calls::ask::<_, Option<Vec<vault::Entry>>>(
                actor,
                READ,
                2,
                (self.binding.manifest.salt, label(b), vec![token]),
            )
            .await??;
            let s = self.state.borrow();
            if let Some(l) = s.travel.residents.get(&token) {
                return Some(Some(l.clone()));
            }
            if s.travel.confirmed != confirmed {
                continue;
            }
            let Some((id, v, bytes)) = rows.first() else {
                return Some(None);
            };
            let mut tail = bytes.as_slice();
            let l = Location::decode(&mut tail).ok()?;
            return (rows.len() == 1 && tail.is_empty() && *id == token && *v == l.version)
                .then_some(Some(l));
        }
        None
    }
}
pub struct Positions<'a>(pub &'a World);
#[service]
impl Positions<'_> {
    #[export]
    pub fn pending(&self) -> (u32, Vec<u64>) {
        let s = self.0.state.borrow();
        (
            s.travel.residents.len() as u32,
            s.travel.residents.first_keys(32),
        )
    }
    #[export]
    pub fn route(&self, token: u64) -> Option<ActorId> {
        self.0
            .state
            .borrow()
            .travel
            .actors
            .get(&bucket(POSITION, token)?.1)
            .copied()
    }
    #[export]
    pub async fn flush(&mut self, token: u64) -> bool {
        require_zero_value();
        let Some(b) = bucket(POSITION, token) else {
            return false;
        };
        let salt = self.0.binding.manifest.salt;
        let tag = label(b);
        let (actor, v, bytes) = {
            let mut s = self.0.state.borrow_mut();
            if !self.0.binding.active() || s.registrations.contains_key(&token) {
                return false;
            }
            let Some(l) = s.travel.residents.get(&token) else {
                return false;
            };
            let v = l.version;
            let bytes = l.encode();
            let actor = if let Some(&a) = s.travel.actors.get(&b.1) {
                a
            } else {
                if !s.can_create() {
                    return false;
                }
                let data = (
                    0x474d0110000000000000000000000000u128.to_be_bytes(),
                    vault::VAULT,
                    salt,
                    tag,
                )
                    .encode();
                let Ok((_, id)) = ::gstd::prog::create_program_bytes_with_gas(
                    partition_code::CODE.into(),
                    (salt, tag).encode(),
                    data,
                    10_000_000_000,
                    0,
                ) else {
                    return false;
                };
                s.travel.actors.insert(b.1, id);
                id
            };
            (actor, v, bytes)
        };
        if calls::ask::<_, bool>(actor, APPLY, 2, (salt, tag, vec![(token, v, bytes)])).await
            != Some(true)
        {
            return false;
        }
        self.0.state.borrow_mut().ack_position(token, v);
        true
    }
}

#[test]
fn late_position_ack_cannot_erase_arrival_or_survey() {
    let mut s = Geography::create([19; 32]);
    let c = s.centers[0];
    let key = (ActorId::new([5; 32]), 1);
    s.travel.birth(1, c, 5);
    s.travel.arrive(1, key, c + 1, 100, 6);
    s.ack_position(1, 1);
    s.registrations.insert(1, key);
    s.ack_position(1, 2);
    assert_eq!(s.travel.position(1), Some((c + 1, 1, 6, Some(key))));
    s.registrations.remove(&1);
    s.set_survey(1, (1, vec![c + 2], 10));
    s.ack_position(1, 2);
    let bytes = s.travel.residents[&1].encode();
    s.ack_position(1, 3);
    assert!(s.travel.residents.is_empty());
    s.install_position(1, Some(Location::decode(&mut bytes.as_slice()).unwrap()));
    assert_eq!(s.travel.residents[&1].survey, Some((1, vec![c + 2], 10)));
    assert_eq!(s.travel.position(1), Some((c + 1, 1, 6, Some(key))));
    s.travel.arrive(1, (key.0, 2), c, 100, 7);
    s.ack_position(1, 3);
    assert_eq!(s.travel.position(1), Some((c, 2, 7, Some((key.0, 2)))));
}
