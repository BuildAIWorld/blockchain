use super::*;
use collections::BTreeMap as Map;

pub const RESOURCE: u32 = 3;
pub const CYCLE: u32 = 10;
pub const TTL: u32 = 60;
pub type Kind = (u32, u32);
pub type Holder = (u32, u64);
pub type ItemId = (u64, u64); // grant, serial
pub type Key = (Holder, u64); // subject, request nonce
pub type Control = (ActorId, u64);
pub const RESIDENT: Holder = (1, 1);
pub const ORGANIZATION: Holder = (9, 1);

#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Natural,
    Output,
    Wild,
    Manufactured,
}

#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Definition {
    pub mode: Mode,
    pub unit: u64,
    pub manifest: Hash32,
    pub cap: u64,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Entry {
    pub definition: Definition,
    pub issued: u64,
    pub reserved: u64,
}

#[sails_type]
#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Balance {
    pub free: u64,
    pub held: u64,
    pub consumed: u128,
    pub recovered: u128,
}

#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Item {
    pub kind: Kind,
    pub source: Key,
    pub owner: Holder,
    pub revision: u64,
    pub born: u32,
    pub retired: u32,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Request {
    pub key: Key,
    pub control: u64,
    pub grant: u64,
    pub source: Option<(ItemId, u64)>,
}

#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResultOfOrder {
    Pending,
    Released,
    Issued(ItemId),
    Produced(u32, u64),
}

#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Order {
    pub request: Request,
    pub accepted: u32,
    pub expires: u32,
    pub period: u32,
    pub result: ResultOfOrder,
    pub closed: u32,
}

pub struct Ledger {
    pub scope: Scope,
    pub decisions: Map<u64, Decision>,
    pub grants: Map<u64, Grant>,
    pub catalog: Map<Kind, Entry>,
    pub next: Map<u32, u32>,
    pub controls: Map<Holder, Control>,
    pub orders: Map<Key, Order>,
    pub items: Map<ItemId, Item>,
    pub production: Map<(ItemId, u32), u32>,
    pub balances: Map<(Holder, u32), Balance>,
    pending: Map<Holder, u64>,
}
impl Ledger {
    pub fn new(scope: Scope, owners: [ActorId; 2]) -> Self {
        assert!(
            scope.origin != ActorId::zero()
                && scope.network != [0; 32]
                && !scope.versions.contains(&0)
                && !scope.authorities.contains(&ActorId::zero())
                && scope.authorities[0] != scope.authorities[1]
                && !owners.contains(&ActorId::zero())
        );
        let mut book = Self {
            scope,
            decisions: Map::new(),
            grants: Map::new(),
            catalog: Map::new(),
            next: Map::new(),
            controls: Map::from([(RESIDENT, (owners[0], 1)), (ORGANIZATION, (owners[1], 1))]),
            orders: Map::new(),
            items: Map::new(),
            production: Map::new(),
            balances: Map::new(),
            pending: Map::new(),
        };
        // Fully issued test lots, independent of Genesis. Recovery never
        // touches their original budgets.
        for (number, cap) in [(0, 20), (1, 10)] {
            let kind = (RESOURCE, number);
            book.register(
                kind,
                Definition {
                    mode: Mode::Natural,
                    unit: 1,
                    manifest: [number as u8 + 1; 32],
                    cap,
                },
            );
            book.catalog.get_mut(&kind).unwrap().issued = cap;
            book.balances.insert(
                (RESIDENT, number),
                Balance {
                    free: cap,
                    ..Default::default()
                },
            );
        }
        book
    }
    pub fn register(&mut self, kind: Kind, definition: Definition) {
        self.next.insert(kind.0, kind.1 + 1);
        self.catalog.insert(
            kind,
            Entry {
                definition,
                issued: 0,
                reserved: 0,
            },
        );
    }
    pub fn balance(&self, h: Holder, resource: u32) -> Balance {
        self.balances
            .get(&(h, resource))
            .copied()
            .unwrap_or_default()
    }
    fn controls(&self, who: ActorId, h: Holder, v: u64) -> bool {
        self.controls.get(&h) == Some(&(who, v))
    }
    pub fn rotate(&mut self, who: ActorId, h: Holder, v: u64, to: ActorId) -> Option<()> {
        if !self.controls(who, h, v)
            || self.pending.contains_key(&h)
            || to == ActorId::zero()
            || to == who
        {
            return None;
        }
        self.controls.insert(h, (to, v.checked_add(1)?));
        Some(())
    }
    fn owned(&self, id: ItemId, h: Holder, revision: u64) -> Option<Item> {
        self.items
            .get(&id)
            .copied()
            .filter(|i| i.owner == h && i.revision == revision && i.retired == 0)
    }
    pub fn transfer(
        &mut self,
        who: ActorId,
        h: Holder,
        v: u64,
        id: ItemId,
        rev: u64,
        to: Holder,
    ) -> Option<()> {
        let mut item = self.owned(id, h, rev)?;
        if !self.controls(who, h, v)
            || !self.controls.contains_key(&to)
            || h == to
            || self.pending.contains_key(&h)
        {
            return None;
        }
        item.owner = to;
        item.revision = rev.checked_add(1)?;
        self.items.insert(id, item);
        Some(())
    }
    pub fn retire(
        &mut self,
        who: ActorId,
        h: Holder,
        v: u64,
        id: ItemId,
        rev: u64,
        now: u32,
    ) -> Option<()> {
        let mut item = self.owned(id, h, rev)?;
        if now == 0 || !self.controls(who, h, v) || self.pending.contains_key(&h) {
            return None;
        }
        item.revision = rev.checked_add(1)?;
        item.retired = now;
        // Original immutable terms govern salvage even after revocation.
        if let Recipe::Make(input, _, _, recover) = self.grants.get(&id.0)?.terms.recipe {
            let mut b = self.balance(h, input);
            b.free = b.free.checked_add(recover)?;
            b.recovered = b.recovered.checked_add(u128::from(recover))?;
            self.balances.insert((h, input), b);
        }
        self.items.insert(id, item);
        Some(())
    }

    // Periods are relative to the item's birth, never to acquisition or
    // authorization. Only the most recently completed interval can be claimed.
    fn output(&self, r: Request, recipe: Recipe, now: u32) -> Option<(Kind, u64, u32)> {
        match (recipe, r.source) {
            (Recipe::Capture(kind) | Recipe::Make(_, _, kind, _), None) => Some((kind, 1, 0)),
            (Recipe::Produce(kind, n, q), Some((id, rev))) => {
                let item = self.owned(id, r.key.0, rev)?;
                let period = now.checked_sub(item.born)? / CYCLE;
                if item.kind != kind
                    || period <= self.production.get(&(id, n)).copied().unwrap_or(0)
                {
                    return None;
                }
                Some(((RESOURCE, n), q, period))
            }
            _ => None,
        }
    }
    pub fn reserve(&mut self, who: ActorId, r: Request, now: u32) -> Option<()> {
        let (h, nonce) = r.key;
        if nonce == 0 || !self.controls(who, h, r.control) {
            return None;
        }
        if let Some(old) = self.orders.get(&r.key) {
            return (old.request == r).then_some(());
        }
        let grant = *self.grants.get(&r.grant)?;
        if self.pending.contains_key(&h) || grant.revoked != 0 || now == 0 {
            return None;
        }
        let expires = now.checked_add(TTL)?;
        let (kind, q, period) = self.output(r, grant.terms.recipe, now)?;
        let entry = self.catalog.get(&kind)?;
        let local = grant.reserved.checked_add(q)?;
        let total = entry.reserved.checked_add(q)?;
        if grant.issued.checked_add(local)? > grant.terms.cap
            || entry.issued.checked_add(total)? > entry.definition.cap
        {
            return None;
        }
        if let Recipe::Make(input, cost, _, _) = grant.terms.recipe {
            let mut b = self.balance(h, input);
            b.free = b.free.checked_sub(cost)?;
            b.held = b.held.checked_add(cost)?;
            self.balances.insert((h, input), b);
        }
        self.grants.get_mut(&r.grant).unwrap().reserved = local;
        self.catalog.get_mut(&kind).unwrap().reserved = total;
        self.pending.insert(h, nonce);
        self.orders.insert(
            r.key,
            Order {
                request: r,
                accepted: now,
                expires,
                period,
                result: ResultOfOrder::Pending,
                closed: 0,
            },
        );
        Some(())
    }
    pub fn release(&mut self, who: ActorId, key: Key, now: u32) -> Option<()> {
        let o = *self.orders.get(&key)?;
        if o.result == ResultOfOrder::Released {
            return Some(());
        }
        let grant = self.grants.get(&o.request.grant)?;
        if o.result != ResultOfOrder::Pending
            || (now < o.expires
                && grant.revoked == 0
                && !self.controls(who, key.0, o.request.control))
        {
            return None;
        }
        if let Recipe::Make(input, cost, _, _) = grant.terms.recipe {
            let mut b = self.balance(key.0, input);
            b.held = b.held.checked_sub(cost)?;
            b.free = b.free.checked_add(cost)?;
            self.balances.insert((key.0, input), b);
        }
        self.finish(o, ResultOfOrder::Released, now);
        Some(())
    }
    fn finish(&mut self, mut o: Order, result: ResultOfOrder, now: u32) {
        // Only a pending order reaches finish. Its immutable recipe fixes both holds.
        let grant = self.grants.get_mut(&o.request.grant).unwrap();
        let (kind, q) = match grant.terms.recipe {
            Recipe::Capture(kind) | Recipe::Make(_, _, kind, _) => (kind, 1),
            Recipe::Produce(_, n, q) => ((RESOURCE, n), q),
        };
        let entry = self.catalog.get_mut(&kind).unwrap();
        grant.reserved = grant.reserved.checked_sub(q).expect("missing grant hold");
        entry.reserved = entry.reserved.checked_sub(q).expect("missing catalog hold");
        o.result = result;
        o.closed = now;
        self.pending.remove(&o.request.key.0);
        self.orders.insert(o.request.key, o);
    }
    pub fn settle(&mut self, who: ActorId, key: Key, now: u32) -> Option<ResultOfOrder> {
        let o = *self.orders.get(&key)?;
        let r = o.request;
        let grant = *self.grants.get(&r.grant)?;
        let terms = grant.terms;
        if who != terms.issuer {
            return None;
        }
        if o.result != ResultOfOrder::Pending {
            return Some(o.result);
        }
        if grant.revoked != 0 || now >= o.expires || now < o.accepted {
            return None;
        }
        // Convert the existing holds without competing for capacity again.
        let (kind, q, period) = self.output(r, terms.recipe, o.accepted)?;
        let local = grant.issued.checked_add(q)?;
        let total = self.catalog.get(&kind)?.issued.checked_add(q)?;
        let h = key.0;
        let result = if let Some((source, _)) = r.source {
            let mut b = self.balance(h, kind.1);
            b.free = b.free.checked_add(q)?;
            self.balances.insert((h, kind.1), b);
            self.production.insert((source, kind.1), period);
            ResultOfOrder::Produced(kind.1, q)
        } else {
            let id = (r.grant, local);
            if let Recipe::Make(input, cost, _, _) = terms.recipe {
                let mut b = self.balance(h, input);
                b.held = b.held.checked_sub(cost)?;
                b.consumed = b.consumed.checked_add(u128::from(cost))?;
                self.balances.insert((h, input), b);
            }
            self.items.insert(
                id,
                Item {
                    kind,
                    source: key,
                    owner: h,
                    revision: 1,
                    born: now,
                    retired: 0,
                },
            );
            ResultOfOrder::Issued(id)
        };
        self.grants.get_mut(&r.grant).unwrap().issued = local;
        self.catalog.get_mut(&kind).unwrap().issued = total;
        self.finish(o, result, now);
        Some(result)
    }
}
