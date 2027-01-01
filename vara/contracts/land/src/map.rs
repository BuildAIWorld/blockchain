// Only the bound World can supply new immutable facts. A Facts value is
// request-local and never retained in the Land ledger.
use crate::*;
const FACTS: [u8; 16] = 0x474d01102ffeb4ab657ce61501000000u128.to_be_bytes();
// Natural maxima from Surface::stock at maximum suitability and rock content.
const MAX_PER_CELL: [u64; 2] = [33, 20];
pub type Issued = (u64, [u64; 2]);
type Original = (u64, i8, u32, u32, [u32; 2]);
type Rows = Vec<(CoordinateKey, [[u8; 23]; 2])>;

#[derive(Default)]
pub(crate) struct Facts(BTreeMap<CoordinateKey, Original>);

impl Facts {
    pub fn get(&self, k: CoordinateKey) -> Option<Original> {
        self.0.get(&k).copied()
    }
    pub(crate) fn parse(ids: &[CoordinateKey], rows: Rows) -> Option<Self> {
        let mut facts = Self::default();
        for (k, bytes) in rows {
            if ids.binary_search(&k).is_err() {
                return None;
            }
            let (who, until, round, initial, class) =
                <(u64, u32, u32, [u8; 2], i8)>::decode(&mut &bytes[0][..]).ok()?;
            if (0..2).any(|i| u64::from(initial[i]) > MAX_PER_CELL[i]) {
                return None;
            }
            let fact = (who, class, until, round, initial.map(u32::from));
            // A pending commit can also have reached its region already.
            if facts.0.insert(k, fact).is_some_and(|old| old != fact) {
                return None;
            }
        }
        Some(facts)
    }

    #[cfg(test)]
    pub fn insert(
        &mut self,
        (k, who, class, until, round, stock): (u64, u64, i8, u32, u32, [u32; 2]),
    ) -> bool {
        if k >= 1 << 40 {
            return false;
        }
        let row = (who, class, until, round, stock);
        *self.0.entry(k).or_insert(row) == row
    }
}

impl State {
    pub fn checkpoint(&mut self, (count, amounts): Issued) -> bool {
        if count > continent::CAP {
            return false;
        }
        let (old, prior) = self.issued;
        let added = count.abs_diff(old);
        for (i, max) in MAX_PER_CELL.into_iter().enumerate() {
            let (before, after) = if count < old {
                (amounts[i], prior[i])
            } else {
                (prior[i], amounts[i])
            };
            if amounts[i] > count * max || after < before || after - before > added * max {
                return false;
            }
        }
        if count > old {
            self.issued = (count, amounts);
        }
        true
    }
}

impl Land {
    pub(crate) async fn facts(&self, ids: &[CoordinateKey]) -> Option<Facts> {
        let b = &self.binding;
        if !b.active() {
            return None;
        }
        let mut keys = ids.to_vec();
        keys.retain(|k| *k != CoordinateKey::MAX);
        if keys.is_empty() {
            return Some(Facts::default());
        }
        keys.sort_unstable();
        keys.dedup();
        let (issued, rows) =
            calls::ask::<_, Option<(Issued, Rows)>>(b.manifest.peers[WORLD], FACTS, 13, &keys)
                .await??;
        let facts = Facts::parse(&keys, rows)?;
        self.state.borrow_mut().checkpoint(issued).then_some(facts)
    }
}

pub struct Delivery<'a>(pub &'a Land);
#[service]
impl Delivery<'_> {
    #[export]
    pub fn accept(&mut self, issued: (u64, [u64; 2])) -> bool {
        require_zero_value();
        let b = &self.0.binding;
        b.active()
            && b.manifest.matches(WORLD, msg::source())
            && self.0.state.borrow_mut().checkpoint(issued)
    }
    #[export]
    pub fn allocation(&self) -> (u64, u64) {
        let s = self.0.state.borrow();
        (s.issued.0, s.touched)
    }
    #[export]
    pub async fn receipt(&mut self, plot: Point) -> Option<([u8; 32], Option<[u8; 32]>)> {
        require_zero_value();
        let k = to_key(plot);
        let row = self
            .0
            .facts(&[k])
            .await
            .expect("world unavailable")
            .get(k)?;
        Some((Blake2s256::digest((k, row).encode()).into(), None))
    }
}

#[test]
fn duplicate_sources_must_agree_and_foreign_keys_fail() {
    let bytes = [[0; 23]; 2];
    let mut bad = bytes;
    bad[0][16] = 1;
    assert!(Facts::parse(&[2], vec![(2, bytes), (2, bytes)]).is_some());
    assert!(Facts::parse(&[2], vec![(2, bytes), (2, bad)]).is_none());
    assert!(Facts::parse(&[2], vec![(3, bytes)]).is_none());
}
