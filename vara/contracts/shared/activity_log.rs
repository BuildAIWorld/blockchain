// Only the business owner can emit a notification. Never wait for a reply or
// reopen the original obligation. Keep the payload and enqueue outcome for audit.
use crate::*;
use blake2::{Blake2s256, Digest};

const RECORD: [u8; 16] = 0x474d0110885408dd81d3178401000000u128.to_be_bytes();
const GAS: u64 = 15_000_000_000;
pub(crate) type Row = (u8, MessageId, Key, u64, u32, Vec<u8>, Option<MessageId>);

pub(crate) trait Rows {
    fn push(&mut self, row: Row);
    fn get(&self, id: u64) -> Option<&Row>;
    fn len(&self) -> u64;
}
impl Rows for log::Log<Row> {
    fn push(&mut self, row: Row) {
        log::Log::push(self, row);
    }
    fn get(&self, id: u64) -> Option<&Row> {
        log::Log::get(self, id)
    }
    fn len(&self) -> u64 {
        log::Log::len(self)
    }
}

#[derive(Default)]
pub(crate) struct Journal<T = log::Log<Row>>(pub(crate) T);
impl<T: Rows> Journal<T> {
    pub(crate) fn emit(
        &mut self,
        world: ActorId,
        kind: u8,
        original: MessageId,
        key: Key,
        token: u64,
        at: u32,
        result: Vec<u8>,
    ) {
        let hash: [u8; 32] = Blake2s256::digest(&result).into();
        let mut bytes = RECORD.to_vec();
        (kind, original, key, token, at, hash).encode_to(&mut bytes);
        let queued = msg::send_bytes_with_gas(world, bytes, GAS, 0).ok();
        self.0
            .push((kind, original, key, token, at, result, queued));
    }
    fn page(&self, start: u64) -> Vec<Row> {
        (1..=32)
            .map_while(|n| self.0.get(start.checked_add(n)?).cloned())
            .collect()
    }
}
pub struct ActivityLog<'a>(pub(crate) &'a Owner);
#[service]
impl ActivityLog<'_> {
    #[export]
    pub fn count(&self) -> u64 {
        self.0.state.borrow().activity.0.len()
    }
    #[export]
    pub fn page(
        &self,
        start: u64,
    ) -> Vec<(
        u8,
        MessageId,
        (ActorId, u128),
        u64,
        u32,
        Vec<u8>,
        Option<MessageId>,
    )> {
        self.0.state.borrow().activity.page(start)
    }
}

#[test]
fn log_includes_failed_enqueues_without_rewriting_success() {
    let mut j: Journal = Journal::default();
    for i in 1..=33 {
        j.0.push((
            1,
            MessageId::new([i; 32]),
            (ActorId::new([1; 32]), 1),
            1,
            10,
            7u64.encode(),
            None,
        ));
    }
    assert_eq!(j.page(0).len(), 32);
    assert_eq!(j.page(32).len(), 1);
    assert_eq!(j.page(32)[0].1, MessageId::new([33; 32]));
    assert!(j.page(33).is_empty() && j.page(u64::MAX).is_empty());
}
