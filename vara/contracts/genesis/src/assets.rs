use super::*;

pub type Stock = [u64; 2];
pub const CLEAR: Stock = [2, 1];
pub const BUILD: u8 = 16;
pub const COMPLETE: u8 = 17;
pub const CANCEL: u8 = 18;
pub const LIST: u8 = 19;
pub const TAKE: u8 = 20;
pub const DEMOLISH: u8 = 21;
pub const EXPIRE: u8 = 22;
pub const NO_WORK: u8 = 1;
pub const NO_TRANSFER: u8 = 2;
pub const NO_HARVEST: u8 = 4;
pub const TTL: u32 = 100;
pub const RECIPE: u16 = 1;

// The only recipes are rehearsal fixtures. No live country currency or tax exists.
fn recipe(kind: u64) -> Option<(Stock, u16)> {
    match kind {
        1 => Some(([2, 0], 5000)),
        2 => Some(([4, 2], 7500)),
        _ => None,
    }
}

#[derive(Default, Clone, Debug, PartialEq, Encode)]
#[codec(crate=scale_codec)]
pub struct Rights {
    pub revision: u64,
    pub jurisdiction: u64,
    pub user: TokenId,
    pub restrictions: u8,
    pub fixture: u64,
    pub order: u64,
}
impl Rights {
    pub fn unlocked(&self, restriction: u8) -> bool {
        self.order == 0 && self.restrictions & restriction == 0
    }
    pub fn bump(&mut self) {
        self.revision = self.revision.checked_add(1).expect("title version");
    }
}

#[derive(Encode)]
#[codec(crate=scale_codec)]
pub struct Job {
    pub plot: Id,
    pub owner: TokenId,
    pub version: u64,
    pub until: u32,
    pub buyer: TokenId,
    pub buyer_epoch: u64,
    pub kind: u64,
    pub input: Stock,
    pub rate: u16,
    pub rule: u16,
    pub outcome: u8,
    pub recovered: Stock,
    pub demolished: bool,
}
#[derive(Default, Encode)]
#[codec(crate=scale_codec)]
pub struct Assets {
    pub trade: trade::Book,
    pub hand: Stock,
    pub escrow: Stock,
    pub installed: Stock,
    pub spent: Stock,
    pub jobs: BTreeMap<u64, Job>,
    // A seller cannot transfer their whole resident while an estate is in flight.
    pub busy: BTreeMap<TokenId, u64>,
}

pub fn move_stock(from: &mut Stock, to: &mut Stock, amount: Stock) -> bool {
    if (0..2).any(|i| from[i] < amount[i] || to[i].checked_add(amount[i]).is_none()) {
        return false;
    }
    for i in 0..2 {
        from[i] -= amount[i];
        to[i] += amount[i];
    }
    true
}
impl Matrix {
    pub fn supply_rows(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        let a = &self.assets;
        [WOOD, ORE]
            .into_iter()
            .enumerate()
            .map(|(i, total)| {
                let pool = [self.wood, self.ore][i];
                let ground = total - pool - self.extracted[i];
                (
                    i as u8,
                    total,
                    pool,
                    ground,
                    a.hand[i],
                    a.escrow[i],
                    a.installed[i],
                    a.spent[i],
                )
            })
            .collect()
    }

    // Rehearsal only. Authority is checked at the message boundary. A zone assignment
    // must not reroll geology, title, building materials, or the private inventory.
    pub fn zone(&mut self, id: Id, revision: u64, country: u64, user: u64, limits: u8) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        if p.owner == 0
            || p.rights.revision != revision
            || p.rights.order != 0
            || limits > 7
            || (user != 0 && !self.people.records.contains_key(&user))
        {
            return false;
        }
        p.rights.jurisdiction = country;
        p.rights.user = user;
        p.rights.restrictions = limits;
        p.rights.bump();
        true
    }

    pub fn estate(
        &mut self,
        actor: TokenId,
        id: Id,
        revision: u64,
        op: u8,
        arg: u64,
        now: u32,
    ) -> bool {
        let Some(p) = self.plots.get_mut(&id) else {
            return false;
        };
        let r = &mut p.rights;
        if revision != r.revision || p.owner == 0 || (op != EXPIRE && actor == 0) {
            return false;
        }
        let a = &mut self.assets;
        match op {
            BUILD | LIST => {
                if actor != p.owner || !r.unlocked(if op == BUILD { NO_WORK } else { NO_TRANSFER })
                {
                    return false;
                }
                let (buyer, kind, input, rate) = if op == BUILD {
                    if !is_plain(p.elevation)
                        || !p.prepared
                        || r.fixture != 0
                        || (r.user != 0 && r.user != actor)
                    {
                        return false;
                    }
                    let Some((input, rate)) = recipe(arg) else {
                        return false;
                    };
                    (0, arg, input, rate)
                } else {
                    if arg == actor || self.people.version(arg) == 0 {
                        return false;
                    }
                    (arg, 0, [0; 2], 0)
                };
                let Some(until) = now.checked_add(TTL) else {
                    return false;
                };
                if op == BUILD {
                    let Some(stock) = self.inventory.get_mut(&actor) else {
                        return false;
                    };
                    if !move_stock(stock, &mut a.escrow, input) {
                        return false;
                    }
                    for i in 0..2 {
                        a.hand[i] -= input[i];
                    }
                }
                r.bump();
                r.order = a.jobs.len() as u64 + 1;
                a.jobs.insert(
                    r.order,
                    Job {
                        plot: id,
                        owner: actor,
                        version: r.revision,
                        until,
                        buyer,
                        buyer_epoch: self.people.version(buyer),
                        kind,
                        input,
                        rate,
                        rule: RECIPE,
                        outcome: 0,
                        recovered: [0; 2],
                        demolished: false,
                    },
                );
                *a.busy.entry(actor).or_default() += 1;
            }
            COMPLETE | TAKE | CANCEL | EXPIRE => {
                if arg == 0 || arg != r.order {
                    return false;
                }
                let Some(job) = a.jobs.get_mut(&arg) else {
                    return false;
                };
                if job.plot != id
                    || job.owner != p.owner
                    || job.version != revision
                    || job.outcome != 0
                {
                    return false;
                }
                match op {
                    COMPLETE if actor == p.owner && job.kind != 0 && now < job.until => {
                        assert!(move_stock(&mut a.escrow, &mut a.installed, job.input));
                        r.fixture = arg;
                    }
                    TAKE if actor == job.buyer
                        && self.people.version(actor) == job.buyer_epoch
                        && now < job.until =>
                    {
                        p.owner = actor;
                        // A separately granted use right survives delivery. Default use follows title.
                    }
                    CANCEL if actor == p.owner => (),
                    EXPIRE if now >= job.until => (),
                    _ => return false,
                }
                if matches!(op, CANCEL | EXPIRE) && job.kind != 0 {
                    assert!(move_stock(
                        &mut a.escrow,
                        self.inventory.entry(job.owner).or_default(),
                        job.input
                    ));
                    for i in 0..2 {
                        a.hand[i] += job.input[i];
                    }
                }
                job.outcome = op;
                let count = a.busy.get_mut(&job.owner).expect("estate lock");
                *count -= 1;
                if *count == 0 {
                    a.busy.remove(&job.owner);
                }
                r.order = 0;
                r.bump();
            }
            DEMOLISH => {
                if actor != p.owner
                    || arg == 0
                    || arg != r.fixture
                    || !r.unlocked(NO_WORK)
                    || (r.user != 0 && r.user != actor)
                {
                    return false;
                }
                let Some(job) = a.jobs.get_mut(&arg) else {
                    return false;
                };
                if job.plot != id || job.outcome != COMPLETE || job.demolished {
                    return false;
                }
                let recovered = job.input.map(|n| n * job.rate as u64 / 10000);
                let lost = core::array::from_fn(|i| job.input[i] - recovered[i]);
                assert!(move_stock(
                    &mut a.installed,
                    self.inventory.entry(actor).or_default(),
                    recovered
                ));
                assert!(move_stock(&mut a.installed, &mut a.spent, lost));
                for i in 0..2 {
                    a.hand[i] += recovered[i];
                }
                job.recovered = recovered;
                job.demolished = true;
                r.fixture = 0;
                r.bump();
            }
            _ => return false,
        }
        true
    }
}
