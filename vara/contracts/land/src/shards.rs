// Land owns the decision. Pending versions remain readable until the exact
// version is acknowledged. No account or title is kept after that handoff.
use crate::*;
use vault::{BAG, Bucket, Entry, LAND as PLOT, bucket, label};
const APPLY: [u8; 16] = 0x474d011022b93e82d021854900000000u128.to_be_bytes();
const READ: [u8; 16] = 0x474d011022b93e82d021854901000000u128.to_be_bytes();
const FLUSH: [u8; 16] = 0x474d0110497ec0a25996b07501000000u128.to_be_bytes();
const LIMIT: usize = 4096;
type Parcel = (Option<title::Title>, Option<[u32; 2]>);
type Pending = BTreeMap<(u8, u64), (u64, Vec<u8>)>;

#[derive(Default)]
pub(crate) struct Journal {
    actors: BTreeMap<Bucket, (ActorId, u64)>,
    pending: Pending,
    generation: u64,
    reserved: usize,
    holds: BTreeMap<Key, (usize, u128)>,
    pub(super) advances: u128,
}
impl Journal {
    pub fn available(&self, n: usize) -> bool {
        self.pending.len() + self.reserved + n <= LIMIT
    }
    pub fn hold(&mut self, key: Key, n: usize, value: u128) {
        assert!(self.available(n) && self.holds.insert(key, (n, value)).is_none());
        self.reserved += n;
        self.advances = self.advances.checked_add(value).unwrap();
    }
    pub fn release(&mut self, key: Key) {
        if let Some((n, value)) = self.holds.remove(&key) {
            self.advances -= value;
            self.reserved -= n;
        }
    }
    fn put(&mut self, role: u8, k: u64, bytes: Vec<u8>) {
        self.generation = self.generation.checked_add(1).unwrap();
        self.pending.insert((role, k), (self.generation, bytes));
        assert!(self.available(0));
    }
    fn batch(&self, b: Bucket) -> Vec<Entry> {
        self.pending
            .iter()
            .filter(|((role, k), _)| bucket(*role, *k) == Some(b))
            .take(vault::BATCH)
            .map(|(&(_, k), (v, row))| (k, *v, row.clone()))
            .collect()
    }
    fn ack(&mut self, b: Bucket, rows: &[Entry]) {
        let a = self.actors.get_mut(&b).unwrap();
        // Even a lost race may have changed the read snapshot.
        a.1 = a.1.checked_add(1).unwrap();
        for (k, v, _) in rows {
            if self.pending.get(&(b.0, *k)).is_some_and(|r| r.0 == *v) {
                self.pending.remove(&(b.0, *k));
            }
        }
    }
    fn actor(&mut self, origin: [u8; 32], b: Bucket) -> Option<ActorId> {
        if let Some((id, _)) = self.actors.get(&b) {
            return Some(*id);
        }
        let init = (
            0x474d0110000000000000000000000000u128.to_be_bytes(),
            vault::VAULT,
            origin,
            label(b),
        )
            .encode();
        let (_, id) = ::gstd::prog::create_program_bytes_with_gas(
            partition_code::CODE.into(),
            (origin, label(b)).encode(),
            init,
            10_000_000_000,
            0,
        )
        .ok()?;
        self.actors.insert(b, (id, 0));
        Some(id)
    }
}

#[derive(Default)]
pub(crate) struct View {
    pub titles: BTreeMap<u64, title::Title>,
    pub ground: BTreeMap<u64, [u32; 2]>,
    pub last: BTreeMap<u64, u64>,
    pub balances: inventory::Balances,
}

impl View {
    fn add(&mut self, role: u8, k: u64, bytes: &[u8]) -> Option<()> {
        let mut tail = bytes;
        match role {
            PLOT => {
                let (title, stock) = Parcel::decode(&mut tail).ok()?;
                if let Some(t) = title {
                    self.titles.insert(k, t);
                }
                if let Some(g) = stock {
                    self.ground.insert(k, g);
                }
            }
            BAG => {
                let (stock, serial) = <(inventory::Stock, u64)>::decode(&mut tail).ok()?;
                self.balances.insert(k, stock);
                self.last.insert(k, serial);
            }
            _ => return None,
        }
        tail.is_empty().then_some(())
    }

    // Install only for a single synchronous business decision. No await while installed.
    pub fn install(self, s: &mut State) {
        assert!(s.titles.is_empty() && s.assets.ground.is_empty() && s.assets.inventory.is_empty());
        s.titles = self.titles;
        s.assets.ground = self.ground;
        s.assets.inventory = self.balances;
        s.assets.trade.last = self.last;
    }
}

impl Land {
    pub(crate) async fn view(&self, ids: &[u64], token: u64) -> Option<View> {
        let mut groups = BTreeMap::<Bucket, Vec<u64>>::new();
        for &k in ids {
            if k != u64::MAX {
                groups.entry(bucket(PLOT, k)?).or_default().push(k);
            }
        }
        if token != 0 {
            groups.insert(bucket(BAG, token)?, vec![token]);
        }
        for keys in groups.values_mut() {
            keys.sort_unstable();
            keys.dedup();
        }
        let origin = self.binding.manifest.salt;
        for _ in 0..3 {
            let mut loaded = BTreeMap::new();
            let mut snapshots = vec![];
            for (&b, keys) in &groups {
                let actor = self.state.borrow().shards.actors.get(&b).copied();
                snapshots.push((b, actor));
                if let Some((id, _)) = actor {
                    for part in keys.chunks(512) {
                        let rows = calls::ask::<_, Option<Vec<Entry>>>(
                            id,
                            READ,
                            2,
                            (origin, label(b), part),
                        )
                        .await??;
                        for (k, v, row) in rows {
                            if v == 0
                                || part.binary_search(&k).is_err()
                                || loaded.insert((b.0, k), row).is_some()
                            {
                                return None;
                            }
                        }
                    }
                }
            }
            let s = self.state.borrow();
            let j = &s.shards;
            if snapshots
                .iter()
                .any(|(b, v)| j.actors.get(b).copied() != *v)
            {
                continue;
            }
            let mut view = View::default();
            for (&(role, _), keys) in &groups {
                for &k in keys {
                    let key = (role, k);
                    if let Some(bytes) = j
                        .pending
                        .get(&key)
                        .map(|r| &r.1)
                        .or_else(|| loaded.get(&key))
                    {
                        view.add(role, k, bytes)?;
                    }
                }
            }
            return Some(view);
        }
        None
    }
}

fn dispatch(b: Bucket) {
    let _ = msg::send_bytes_with_gas(exec::program_id(), (FLUSH, b).encode(), 45_000_000_000, 0);
}
impl State {
    pub(crate) fn stage(&mut self, ids: &[u64], token: u64) {
        let mut scopes = vec![];
        for &k in ids {
            let row = (self.titles.get(&k), self.assets.ground.get(&k));
            assert!(row.0.is_some() || row.1.is_some());
            self.shards.put(PLOT, k, row.encode());
            scopes.push(bucket(PLOT, k).unwrap());
        }
        if token != 0 {
            self.shards.put(
                BAG,
                token,
                (self.assets.inventory[&token], self.last_order(token)).encode(),
            );
            scopes.push(bucket(BAG, token).unwrap());
        }
        self.titles.clear();
        self.assets.ground.clear();
        self.assets.inventory.clear();
        self.assets.trade.last.clear();
        scopes.sort_unstable();
        scopes.dedup();
        for b in scopes {
            dispatch(b);
        }
    }
}

pub struct Ledger<'a>(pub &'a Land);
#[service]
impl Ledger<'_> {
    #[export]
    pub fn route(&self, scope: (u8, u64)) -> Option<ActorId> {
        self.0.state.borrow().shards.actors.get(&scope).map(|a| a.0)
    }
    #[export]
    pub fn backlog(&self) -> (u32, u32, u32, Vec<(u8, u64)>) {
        let s = self.0.state.borrow();
        let j = &s.shards;
        let mut scopes: Vec<_> = j
            .pending
            .keys()
            .filter_map(|&(role, k)| bucket(role, k))
            .collect();
        scopes.sort_unstable();
        scopes.dedup();
        (
            j.pending.len() as u32,
            j.reserved as u32,
            (s.titles.len() + s.assets.ground.len() + s.assets.inventory.len()) as u32,
            scopes,
        )
    }
    #[export]
    pub async fn flush(&mut self, scope: (u8, u64)) -> bool {
        require_zero_value();
        let origin = self.0.binding.manifest.salt;
        let (actor, rows) = {
            let mut s = self.0.state.borrow_mut();
            let rows = s.shards.batch(scope);
            if rows.is_empty() {
                return false;
            }
            // A new child can draw only on donations, including during authorization.
            if !s.shards.actors.contains_key(&scope) && !s.can_create() {
                return false;
            }
            let Some(id) = s.shards.actor(origin, scope) else {
                return false;
            };
            (id, rows)
        };
        if calls::ask::<_, bool>(actor, APPLY, 2, (origin, label(scope), &rows)).await != Some(true)
        {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        s.shards.ack(scope, &rows);
        if !s.shards.batch(scope).is_empty() {
            dispatch(scope);
        }
        true
    }
}

#[test]
fn a_delayed_ack_never_evicts_a_later_sale_or_extraction() {
    let mut j = Journal::default();
    let b = bucket(PLOT, 0).unwrap();
    j.actors.insert(b, (ActorId::zero(), 0));
    let key = (ActorId::zero(), 1);
    j.hold(key, LIMIT, 17);
    assert_eq!(j.advances, 17);
    assert!(!j.available(1));
    j.release(key);
    assert_eq!(j.advances, 0);
    j.put(PLOT, 0, vec![1]);
    let first = j.batch(b);
    j.put(PLOT, 0, vec![2]);
    j.ack(b, &first);
    let second = j.batch(b);
    assert_eq!(second[0].2, vec![2]);
    j.ack(b, &second);
    j.ack(b, &first);
    assert!(j.pending.is_empty() && j.available(LIMIT));
}

#[test]
fn remote_balance_and_title_override_defaults_after_rehydration() {
    let k = to_key((-1, 0));
    let mut facts = Facts::default();
    assert!(facts.insert((k, 1, 2, 30, 1, [2, 1])));
    let mut s = State::default();
    assert!(s.checkpoint((1, [2, 1])));
    assert!(s.harvest(&facts, 7, k, 0, 2, 2, 30));
    assert!(s.buy(&facts, 7, &[k], 31));
    assert!(s.harvest(&facts, 7, k, 1, 1, 1, 32));
    let parcel = (s.titles.remove(&k), s.assets.ground.remove(&k)).encode();
    let stock = (s.assets.inventory.remove(&7).unwrap(), 13u64).encode();
    let mut restored = View::default();
    restored.add(PLOT, k, &parcel).unwrap();
    restored.add(BAG, 7, &stock).unwrap();
    assert_eq!(restored.last[&7], 13);
    restored.install(&mut s);
    assert!(!s.harvest(&facts, 7, k, 0, 2, 2, 33));
    assert!(!s.buy(&facts, 8, &[k], 33));
    assert!(!s.prepare(&facts, 8, k));
    assert!(s.prepare(&facts, 7, k));
    assert_eq!(s.title_at(k).rights.revision, 2);
    assert_eq!(s.assets.inventory[&7], [0, 0]);
    assert_eq!(s.assets.spent, [2, 1]);
    assert_eq!(s.assets.ground[&k], [0, 0]);
    assert_eq!(s.touched, 1);
    let mut corrupt = stock;
    corrupt.push(0);
    assert!(View::default().add(BAG, 7, &corrupt).is_none());
}

#[test]
#[ignore = "all land buckets and 400M distinct backpack owners with synthetic addresses"]
fn directory_load() {
    let mut j = Journal::default();
    let bags = 400_000_000u64.div_ceil(1 << 20);
    let keys = || {
        (1..=u64::from(region::REGIONS))
            .map(|i| (PLOT, i))
            .chain((0..bags).map(|i| (BAG, i)))
    };
    let address = |b: Bucket| ActorId::new(Blake2s256::digest((b"directory", b).encode()).into());
    for b in keys() {
        assert!(j.actors.insert(b, (address(b), 1)).is_none());
    }
    for b in keys() {
        assert_eq!(j.actors[&b], (address(b), 1));
    }
    println!(
        "regions={} backpacks={bags} rows={} bytes={}",
        region::REGIONS,
        j.actors.len(),
        j.actors.encoded_size()
    );
}
