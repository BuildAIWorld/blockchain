use crate::*;

// Serial, birthplace, block, UTC milliseconds, original signed message,
// birth name, immutable appearance, gender. No city or country exists in v1.
pub type Record = (u64, Id, u32, u64, MessageId, String, u32, u8);
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Residents {
    pub control: protocol::log::Log<identity::Control>,
    // Signer, immutable record and accepted model revision stay together through transfers.
    pub records: BTreeMap<TokenId, (ActorId, Record, u32)>,
    pub minted: BTreeMap<ActorId, TokenId>,
    pub tokens: BTreeMap<ActorId, TokenId>,
    pub handovers: transfers::Handovers,
    pub origins: [u64; 12],
    pub serials: BTreeMap<u64, ActorId>,
}
impl Residents {
    pub fn version(&self, token: TokenId) -> u64 {
        self.control
            .get(token)
            .map_or(0, |c| c.changes.len() as u64 + 1)
    }
}

impl Genesis {
    pub(crate) fn register_birth(
        &self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: Id,
        name: String,
        model: u32,
        gender: u8,
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
        edition: (u32, [u8; 32]),
    ) -> bool {
        if !self.binding.active(scope) {
            assert!(msg::source() == self.birth);
            pay(who, msg::value());
            return false;
        }
        assert!(msg::source() == self.birth);
        let value = msg::value();
        let now = exec::block_height();
        let mut s = self.state.borrow_mut();
        if nonce == 0 || s.receipts.contains_key(&(who, nonce)) || s.lifecycle.phase(now) >= 2 {
            pay(who, value);
            return false;
        }
        let rules = s.rules.at(now);
        if s.catalog.current((catalog::PERSON, model)) != Some(edition)
            || !s.lifecycle.permits(6, now)
            || now >= valid_before
            || quoted != rules.id
            || value != rules.birth
        {
            let round = s.round;
            s.receipts
                .insert((who, nonce), (6, 0, round, vec![tile], 0, value, rules.id));
            s.account_value(
                (who, nonce),
                message,
                value,
                self.developer,
                quoted,
                valid_before,
                0,
                0,
            );
            return false;
        }
        let enrolled = s.enroll(
            who,
            nonce,
            (
                0,
                tile,
                now,
                // Archive the chain date of this acceptance for display only.
                exec::block_timestamp(),
                message,
                name,
                model,
                gender,
            ),
        );
        s.account_value(
            (who, nonce),
            message,
            value,
            self.developer,
            quoted,
            valid_before,
            0,
            0,
        );
        enrolled
    }
}

impl Matrix {
    pub(crate) fn mint(&mut self, who: ActorId, mut record: Record) {
        let tile = record.1;
        // Immutable birthplace statistics, independent of current land ownership.
        let (x, z) = coords(tile).unwrap();
        let region = self
            .centers
            .iter()
            .enumerate()
            .min_by_key(|(_, c)| {
                let (a, b) = coords(**c).unwrap();
                x.abs_diff(a) + z.abs_diff(b)
            })
            .unwrap()
            .0;
        self.people.origins[region] += 1;
        record.0 = self.people.records.len() as u64 + 1;
        assert!(self.people.control.push(Default::default()) == record.0);
        if DEPLOYMENT >= 23 {
            self.travel.birth(record.0, tile, record.2);
        }
        self.people.serials.insert(record.0, who);
        self.people.minted.insert(who, record.0);
        self.people.tokens.insert(who, record.0);
        let (revision, _) = self
            .catalog
            .current((catalog::PERSON, record.6))
            .expect("unknown model");
        self.people
            .records
            .insert(record.0, (who, record, revision));
    }

    pub fn enroll(&mut self, who: ActorId, nonce: u128, record: Record) -> bool {
        if nonce == 0 || who == ActorId::zero() || self.receipts.contains_key(&(who, nonce)) {
            return false;
        }
        let tile = record.1;
        let r = self.rules.at(record.2);
        let ok = !self.people.minted.contains_key(&who)
            && !self.people.tokens.contains_key(&who)
            && self.plots.get(&tile).is_some_and(|p| is_plain(p.elevation));
        if ok {
            self.mint(who, record);
        }
        self.receipts.insert(
            (who, nonce),
            (
                6,
                if ok { 2 } else { 0 },
                self.round,
                vec![tile],
                if ok { r.birth } else { 0 },
                if ok { 0 } else { r.birth },
                r.id,
            ),
        );
        ok
    }
}

#[test]
fn chain_date_is_archived_without_affecting_birth_or_price() {
    let enroll = |timestamp| {
        let mut m = Matrix::create([7; 32]);
        let tile = m.centers[0];
        m.plots.get_mut(&tile).unwrap().elevation = 1;
        let who = ActorId::new([1; 32]);
        let record = (
            0,
            tile,
            7,
            timestamp,
            MessageId::zero(),
            String::from("海"),
            24,
            0,
        );
        assert!(m.enroll(who, 1, record));
        let (_, stored, _) = &m.people.records[&1];
        assert_eq!((stored.2, stored.3), (7, timestamp));
        m.receipts.remove(&(who, 1)).unwrap()
    };
    assert_eq!(enroll(0), enroll(u64::MAX));
}

#[test]
fn shared_birthplace_is_immutable_and_independent_of_title() {
    let mut m = Matrix::create([7; 32]);
    let tile = m.centers[0];
    m.plots.get_mut(&tile).unwrap().elevation = 1;
    let who = |v| ActorId::new([v; 32]);
    let mut record = (
        0,
        tile,
        7,
        123,
        MessageId::zero(),
        String::from("海"),
        24,
        0,
    );
    assert!(m.enroll(who(1), 1, record.clone()));
    assert!(!m.enroll(who(1), 1, record.clone()));
    assert!(m.buy(1, &[tile], 8));
    record.2 = 1_000_000;
    assert!(m.enroll(who(2), 1, record.clone()));
    assert_eq!(m.plots[&tile].owner, 1);
    let stock = m.plots[&tile].wood;
    assert!(!m.harvest(2, tile, 0, stock, 1));
    m.inventory.insert(2, [2, 1]);
    assert!(!m.prepare(2, tile));
    assert_eq!(m.plots[&tile].wood, stock);
    assert_eq!(m.inventory[&2], [2, 1]);
    assert_eq!(m.people.serials[&2], who(2));
    assert_eq!(m.people.origins[0], 2);
    assert_eq!(m.receipts[&(who(2), 1)].4, IDENTITY_FEE);

    record.1 = tile + 1;
    let public = m.plots.get_mut(&record.1).unwrap();
    public.elevation = 2;
    public.sale = false;
    assert!(m.enroll(who(3), 1, record.clone()));
    assert!(!m.enroll(who(2), 2, record));
    assert_eq!(m.people.records[&2].1.1, tile);
    assert_eq!(m.receipts[&(who(2), 2)].5, IDENTITY_FEE);
}

#[test]
fn only_revealed_plains_allow_birth() {
    let mut m = Matrix::create([7; 32]);
    let tile = m.centers[0];
    let who = ActorId::new([1; 32]);
    let record = |id| {
        (
            0,
            id,
            1,
            123,
            MessageId::zero(),
            String::from("River"),
            1,
            0,
        )
    };
    assert!(!m.enroll(who, 1, record(tile + 2)));
    for (i, height) in [-3, -2, -1, 0, 3, 4].iter().enumerate() {
        m.plots.get_mut(&tile).unwrap().elevation = *height;
        let nonce = 2 + i as u128;
        assert!(!m.enroll(who, nonce, record(tile)));
        assert_eq!(m.receipts[&(who, nonce)].5, IDENTITY_FEE);
    }
    assert!(m.people.records.is_empty());
}

#[test]
fn selling_every_plot_preserves_all_birthplaces() {
    let mut world = Matrix::create([1; 32]);
    let buyer = 1;
    let ids: Vec<_> = world.plots.keys().copied().collect();
    let count = world
        .plots
        .values()
        .filter(|p| is_plain(p.elevation))
        .count() as u64;
    assert!(count >= 6 * world.centers.len() as u64);
    assert_eq!(world.habitable, count);
    for batch in ids.chunks(MAX_BATCH) {
        assert!(world.buy(buyer, batch, 0));
    }
    assert_eq!(world.sales, ids.len() as u64);
    assert_eq!(world.habitable, count);
}
