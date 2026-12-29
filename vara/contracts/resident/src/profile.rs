use crate::*;

// Serial, birthplace, block, UTC milliseconds, original signed message,
// birth name, immutable appearance, gender. No city or country exists in v1.
pub type Record = (u64, CoordinateKey, u32, u64, MessageId, String, u32, u8);
pub fn view(r: &Record) -> (u64, Point, u32, u64, MessageId, String, u32, u8) {
    (r.0, to_point(r.1), r.2, r.3, r.4, r.5.clone(), r.6, r.7)
}
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Residents {
    pub control: log::Log<identity::Control>,
    // Signer, immutable record and accepted model revision stay together through transfers.
    pub records: Store<TokenId, (ActorId, Record, u32)>,
    pub minted: BTreeMap<ActorId, TokenId>,
    pub tokens: BTreeMap<ActorId, TokenId>,
    pub handovers: transfers::Handovers,
    pub digests: Store<u64, [u8; 32]>,
    pub origins: [u64; 12],
    pub serials: Store<u64, ActorId>,
}
impl Residents {
    pub fn version(&self, token: TokenId) -> u64 {
        self.control
            .get(token)
            .map_or(0, |c| c.changes.len() as u64 + 1)
    }
}
