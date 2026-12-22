// Only the finite production book moves. Control, debit, supply and issued
// serials are always read from the original world ledger.
use super::*;
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
type Hash = [u8; 32];
type Plan = (Hash, ActorId, u32, u32);
type Seal = (Hash, ActorId, Hash, u32);
type Header = [u8; 16];
const RECORD_SEAL: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x80, 0x38, 0xe6, 0x7e, 0xcc, 0xa9, 0x16, 0x1b, 0x09, 0x00, 0x00, 0x00,
];
const RECORD_ABORT: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x80, 0x38, 0xe6, 0x7e, 0xcc, 0xa9, 0x16, 0x1b, 0x08, 0x00, 0x00, 0x00,
];
const STAGE: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xe1, 0xb5, 0x64, 0x28, 0x67, 0x6d, 0x4d, 0x25, 0x05, 0x00, 0x00, 0x00,
];
const ISSUER: [u8; 16] = 0x474d01100a992c2f43b25e6c01000000u128.to_be_bytes();
const CONTROLLER: [u8; 16] = 0x474d011098e5bb3aefa9846b04000000u128.to_be_bytes();

#[derive(Encode, Decode, Clone)]
#[codec(crate=scale_codec)]
struct Snapshot {
    items: BTreeMap<u64, Source>,
    balances: BTreeMap<u64, u128>,
    history: BTreeMap<u64, Vec<u32>>,
}
impl Snapshot {
    fn valid(&self, stop: u32) -> bool {
        // The charter limits this particular issuer to two tools.
        if self.items.len() > 2 || self.history.len() > 2 {
            return false;
        }
        let mut totals = BTreeMap::new();
        for (&serial, s) in &self.items {
            let periods = self.history.get(&serial).map_or(&[][..], Vec::as_slice);
            if serial == 0
                || s.owner == 0
                || s.started >= stop
                || s.issued > LIMIT
                || periods.len() != s.issued as usize
                || periods.first() == Some(&0)
                || periods.windows(2).any(|w| w[0] >= w[1])
                || periods.last().copied().unwrap_or(0) != s.last
                || s.last > (stop - 1 - s.started) / CYCLE
            {
                return false;
            }
            if s.issued != 0 {
                *totals.entry(s.owner).or_insert(0u128) += u128::from(s.issued);
            }
        }
        self.history.keys().all(|k| self.items.contains_key(k)) && totals == self.balances
    }
}
#[derive(Default)]
pub(super) struct State {
    predecessor: ActorId,
    plan: Option<Plan>,
    seal: Option<Seal>,
    staged: Option<(Hash, Hash)>,
    aborted: Option<Hash>,
    pub(super) history: BTreeMap<u64, Vec<u32>>,
}
impl State {
    pub(super) fn new(predecessor: ActorId) -> Self {
        Self {
            predecessor,
            ..Default::default()
        }
    }
    pub(super) fn standby(&self) -> bool {
        self.predecessor != ActorId::zero()
    }
    pub(super) fn writable(&self, now: u32) -> bool {
        if self.standby() {
            return self.seal.is_some();
        }
        self.seal.is_none() && self.plan.is_none_or(|p| now < p.2)
    }
    fn schedule(&mut self, p: Plan, now: u32) -> bool {
        if self.standby()
            || self.seal.is_some()
            || p.0 == [0; 32]
            || p.1 == ActorId::zero()
            || p.2 >= p.3
            || self.plan.is_some_and(|old| old != p)
        {
            return false;
        }
        if now >= p.3 {
            self.plan = None;
            self.aborted = Some(p.0);
        } else {
            self.plan = Some(p);
        }
        true
    }
    fn finish(&mut self, p: Plan, digest: Hash, now: u32) -> bool {
        if self.standby()
            || self.plan != Some(p)
            || self.seal.is_some()
            || !(p.2..p.3).contains(&now)
        {
            return false;
        }
        self.seal = Some((p.0, p.1, digest, now));
        true
    }
    fn activate(&mut self, seal: Seal) -> bool {
        if !self.standby()
            || self.predecessor != seal.1
            || self.staged != Some((seal.0, seal.2))
            || self.seal.is_some_and(|s| s != seal)
        {
            return false;
        }
        self.seal = Some(seal);
        true
    }
}

async fn read<T: Decode>(to: ActorId, mut h: Header, route: u8, args: impl Encode) -> Option<T> {
    let mut data = h.to_vec();
    args.encode_to(&mut data);
    let reply = msg::send_bytes_for_reply(to, data, 0, 0).ok()?.await.ok()?;
    h[14] = route;
    let mut bytes = reply.strip_prefix(&h)?;
    let result = T::decode(&mut bytes).ok()?;
    bytes.is_empty().then_some(result)
}
fn notify(root: ActorId, h: Header, args: impl Encode) -> bool {
    let mut data = h.to_vec();
    args.encode_to(&mut data);
    msg::send_bytes_with_gas(root, data, 24_000_000_000, 0).is_ok()
}
impl Workshop {
    pub(super) async fn current(&self, token: u64, epoch: u64) -> bool {
        let actor = msg::source();
        read::<Option<(ActorId, u64)>>(
            self.binding.manifest.peers[manifest::RESIDENT],
            CONTROLLER,
            2,
            token,
        )
        .await
            == Some(Some((actor, epoch)))
    }
    fn snapshot(&self) -> Snapshot {
        Snapshot {
            items: self.items.borrow().clone(),
            balances: self.balances.borrow().clone(),
            history: self.migration.borrow().history.clone(),
        }
    }
    fn digest(&self, old: ActorId, p: Plan, book: &Snapshot) -> Hash {
        Blake2s256::digest(
            (
                b"MAW/Workshop/2",
                self.root,
                self.ledger,
                self.issuer,
                old,
                p,
                CYCLE,
                LIMIT,
                book,
            )
                .encode(),
        )
        .into()
    }
}
pub struct Succession<'a>(pub(super) &'a Workshop);
fn clean() -> u32 {
    assert_eq!(msg::value(), 0);
    exec::block_height()
}
#[service]
impl Succession<'_> {
    #[export]
    pub fn schedule(&mut self, id: [u8; 32], next: ActorId, stop: u32, end: u32) -> bool {
        let now = clean();
        if msg::source() != self.0.root
            || !self
                .0
                .migration
                .borrow_mut()
                .schedule((id, next, stop, end), now)
        {
            return false;
        }
        if now >= end {
            self.relay();
        }
        true
    }
    #[export]
    pub fn state(
        &self,
    ) -> (
        ActorId,
        bool,
        Option<([u8; 32], ActorId, u32, u32)>,
        Option<([u8; 32], [u8; 32])>,
        Option<([u8; 32], ActorId, [u8; 32], u32)>,
    ) {
        let m = self.0.migration.borrow();
        (
            m.predecessor,
            m.writable(exec::block_height()),
            m.plan,
            m.staged,
            m.seal,
        )
    }
    #[export]
    pub fn history(&self, serial: u64) -> Vec<u32> {
        self.0
            .migration
            .borrow()
            .history
            .get(&serial)
            .cloned()
            .unwrap_or_default()
    }
    #[export]
    pub async fn seal(&mut self, id: [u8; 32]) -> bool {
        let now = clean();
        let Some(plan) = self.0.migration.borrow().plan else {
            return false;
        };
        if id != plan.0
            || !(plan.2..plan.3).contains(&now)
            || self.0.migration.borrow().seal.is_some()
        {
            return false;
        }
        type Grant = (
            (ActorId, (u32, u32, u32), [u64; 2], u64),
            u64,
            u64,
            u32,
            u32,
        );
        let Some(Some(((actor, _, _, cap), held, issued, _, revoked))) =
            read::<Option<Grant>>(self.0.ledger, ISSUER, 7, self.0.issuer).await
        else {
            return false;
        };
        if actor != exec::program_id()
            || cap != 2
            || revoked == 0
            || held != 0
            || issued != self.0.items.borrow().len() as u64
        {
            return false;
        }
        let book = self.0.snapshot();
        if !book.valid(plan.2) {
            return false;
        }
        let hash = self.0.digest(actor, plan, &book);
        let ready = read::<Option<Hash>>(plan.1, STAGE, 4, (plan, book.encode(), hash)).await;
        if ready != Some(Some(hash))
            || !self
                .0
                .migration
                .borrow_mut()
                .finish(plan, hash, exec::block_height())
        {
            return false;
        }
        self.relay();
        true
    }
    #[export]
    pub fn stage(
        &mut self,
        plan: ([u8; 32], ActorId, u32, u32),
        bytes: Vec<u8>,
        digest: [u8; 32],
    ) -> Option<[u8; 32]> {
        let now = clean();
        let mut m = self.0.migration.borrow_mut();
        if !m.standby()
            || msg::source() != m.predecessor
            || plan.1 != exec::program_id()
            || !(plan.2..plan.3).contains(&now)
            || m.seal.is_some()
            || bytes.len() > 2048
            || m.staged.is_some_and(|s| s != (plan.0, digest))
        {
            return None;
        }
        let book = Snapshot::decode(&mut &bytes[..]).ok()?;
        if book.encode() != bytes
            || !book.valid(plan.2)
            || self.0.digest(m.predecessor, plan, &book) != digest
        {
            return None;
        }
        *self.0.items.borrow_mut() = book.items;
        *self.0.balances.borrow_mut() = book.balances;
        m.history = book.history;
        m.staged = Some((plan.0, digest));
        Some(digest)
    }
    #[export]
    pub fn activate(&mut self, id: [u8; 32], old: ActorId, digest: [u8; 32], at: u32) -> bool {
        clean();
        msg::source() == self.0.root
            && self
                .0
                .migration
                .borrow_mut()
                .activate((id, old, digest, at))
    }
    #[export]
    pub fn relay(&mut self) -> bool {
        let now = clean();
        let mut m = self.0.migration.borrow_mut();
        if m.standby() {
            return false;
        }
        if let Some(seal) = m.seal {
            return notify(self.0.root, RECORD_SEAL, seal);
        }
        if let Some(p) = m.plan {
            if now < p.3 {
                return false;
            }
            m.schedule(p, now);
        }
        m.aborted
            .is_some_and(|id| notify(self.0.root, RECORD_ABORT, id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn id(n: u8) -> ActorId {
        ActorId::new([n; 32])
    }
    fn plan() -> Plan {
        ([1; 32], id(3), 20, 40)
    }
    #[test]
    fn only_the_old_writer_can_choose_abort_or_seal() {
        let mut old = State::default();
        let p = plan();
        assert!(old.schedule(p, 14));
        assert!(old.writable(19));
        assert!(!old.writable(20));
        assert!(!old.finish(p, [9; 32], 19));
        assert!(!old.finish(p, [9; 32], 40));
        assert!(!old.writable(41));
        assert!(old.schedule(p, 41));
        assert!(old.writable(41));
        assert!(!old.finish(p, [9; 32], 25));
        let next = ([2; 32], id(4), 51, 60);
        assert!(old.schedule(next, 42));
        assert!(!old.schedule(p, 43));
        assert!(old.finish(next, [7; 32], 59));
        assert!(!old.finish(next, [7; 32], 59));
        assert!(!old.schedule(next, 60));
        assert!(!old.writable(u32::MAX));
    }
    #[test]
    fn staging_does_not_activate_and_replays_cannot_replace_the_import() {
        let mut second = State::new(id(1));
        let seal = ([8; 32], id(1), [7; 32], 32);
        assert!(!second.activate(seal));
        second.staged = Some((seal.0, seal.2));
        assert!(!second.writable(33));
        assert!(!second.activate((seal.0, id(2), seal.2, 32)));
        assert!(!second.activate((seal.0, id(1), [9; 32], 32)));
        assert!(second.activate(seal));
        assert!(second.activate(seal));
        assert!(!second.activate((seal.0, id(1), seal.2, 33)));
        assert!(second.writable(34));
        assert!(!second.schedule(plan(), 34));
    }
    #[test]
    fn equal_total_does_not_excuse_swapped_holders_or_rewritten_history() {
        let book = Snapshot {
            items: BTreeMap::from([
                (
                    1,
                    Source {
                        owner: 1,
                        started: 10,
                        last: 3,
                        issued: 2,
                    },
                ),
                (
                    5,
                    Source {
                        owner: 2,
                        started: 10,
                        last: 1,
                        issued: 1,
                    },
                ),
            ]),
            balances: BTreeMap::from([(1, 2), (2, 1)]),
            history: BTreeMap::from([(1, vec![1, 3]), (5, vec![1])]),
        };
        assert!(book.valid(41));
        assert!(!book.valid(40));
        let mut bad = book.clone();
        bad.balances = BTreeMap::from([(2, 2), (1, 1)]);
        assert!(!bad.valid(41));
        let mut bad = book.clone();
        bad.history.insert(1, vec![3, 3]);
        assert!(!bad.valid(41));
        bad.history.insert(1, vec![2, 3]);
        assert!(bad.valid(41));
        let shop = Workshop {
            binding: Binding::test_binding(WORKSHOP),
            root: id(1),
            ledger: id(2),
            issuer: 1,
            items: Default::default(),
            balances: Default::default(),
            migration: Default::default(),
        };
        let commit = shop.digest(id(3), plan(), &book);
        assert_ne!(commit, shop.digest(id(3), plan(), &bad));
        assert_ne!(commit, shop.digest(id(4), plan(), &book));
    }
}
