// Included by each coordinator. The two directories have separate authorities and salts.
const WRITE: [u8; 16] = 0x474d0110ec5c0658a4f282af00000000u128.to_be_bytes();
const FIND: [u8; 16] = 0x474d0110ec5c0658a4f282af02000000u128.to_be_bytes();
const BASE: u32 = 1 << 25;
const LIMIT: usize = 4096;
#[derive(Default)]
pub(crate) struct Directory {
    heads: Store<u64, ActorId>,
    pub(crate) changed: u64,
    pub(crate) checking: u128,
}
fn lane(key: &[u8]) -> u8 {
    Blake2s256::digest(key)[0]
}
fn order(key: Key) -> Vec<u8> {
    (0u8, key).encode()
}
type Proof = (Option<Vec<u8>>, [u8; 32]);

impl State {
    fn successor(&mut self, origin: [u8; 32], group: u8, old: Option<ActorId>) -> Option<ActorId> {
        let current = self
            .archive
            .heads
            .get(&u64::from(group))
            .copied();
        if current != old {
            return current;
        }
        if !self.can_create() {
            return None;
        }
        let prev: [u8; 32] = old.unwrap_or_default().into();
        let scope = BASE + u32::from(group);
        let data = (
            0x474d0110000000000000000000000000u128.to_be_bytes(),
            scope,
            origin,
            prev,
        )
            .encode();
        let (_, id) = ::gstd::prog::create_program_bytes_with_gas(
            partition_code::CODE.into(),
            (origin, scope, prev).encode(),
            data,
            10_000_000_000,
            0,
        )
        .ok()?;
        self.archive
            .heads
            .insert(u64::from(group), id);
        Some(id)
    }
}
impl Owner {
    pub(crate) async fn stored(&self, k: &[u8]) -> Option<Option<Vec<u8>>> {
        let Some(mut actor) = self
            .state
            .borrow()
            .archive
            .heads
            .get(&u64::from(lane(k)))
            .copied()
        else {
            return Some(None);
        };
        loop {
            let (value, prior) =
                calls::ask::<_, Option<Proof>>(actor, FIND, 3, (self.binding.manifest.salt, k))
                    .await??;
            if value.is_some() || prior == [0; 32] {
                return Some(value);
            }
            actor = ActorId::new(prior);
        }
    }

    // Do this before Request::begin. A competing in-flight request is checked
    // by begin, and eviction during a remote lookup invalidates the lookup.
    pub async fn fresh(&self, key: Key) -> bool {
        let value = msg::value();
        let changed = {
            let mut s = self.state.borrow_mut();
            if !self.binding.active()
                || !s.room()
                || s.receipts.contains_key(&key)
                || s.inflight.contains_key(&key)
            {
                return false;
            }
            s.archive.checking = s.archive.checking.checked_add(value).unwrap();
            s.archive.changed
        };
        let result = self.stored(&order(key)).await;
        let mut s = self.state.borrow_mut();
        s.archive.checking -= value;
        result == Some(None) && s.archive.changed == changed && s.room()
    }

    async fn save(&self, k: Vec<u8>, bytes: &[u8]) -> bool {
        let group = lane(&k);
        let salt = self.binding.manifest.salt;
        let Some(mut a) = self.state.borrow_mut().successor(salt, group, None) else {
            return false;
        };
        for _ in 0..2 {
            match self.stored(&k).await {
                Some(Some(prior)) => return prior == bytes,
                None => return false,
                Some(None) => {}
            }
            let Some(Some((page, _, _))) =
                calls::ask::<_, Option<(u32, u32, [u8; 32])>>(a, WRITE, 3, (salt, &k, bytes)).await
            else {
                return false;
            };
            if page != u32::MAX {
                return self.stored(&k).await.flatten().as_deref() == Some(bytes);
            }
            let Some(next) = self.state.borrow_mut().successor(salt, group, Some(a)) else {
                return false;
            };
            a = next;
        }
        false
    }
}
