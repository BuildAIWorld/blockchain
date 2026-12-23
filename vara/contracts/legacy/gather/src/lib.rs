#![cfg_attr(target_arch = "wasm32", no_std)]
use collections::BTreeMap;
use sails_rs::{gstd::msg, prelude::*};

type Plot = (u16, ActorId, bool, i8, u16, u16, u32);
type Snapshot = (
    u32,
    u32,
    u16,
    u16,
    Vec<Plot>,
    Vec<u16>,
    Option<(u32, Vec<u16>, u128)>,
    u32,
);
type Receipt = (u16, u32, u8, u8);

// Only the bound Atlas can supply ownership and initial deposits. Its plots are immutable.
async fn read_plot(land: ActorId, country: u8, id: u16) -> Option<Plot> {
    let mut header = sails_rs::hex::decode("474d0110522195d098686d8905000000").unwrap();
    let mut input = header.clone();
    (country, ActorId::zero()).encode_to(&mut input);
    let reply = msg::send_bytes_with_gas_for_reply(land, input, 6_000_000_000, 0, 0)
        .ok()?
        .await
        .ok()?;
    header[14] = 1;
    let bytes = reply.strip_prefix(header.as_slice())?;
    Snapshot::decode(&mut &bytes[..])
        .ok()?
        .4
        .into_iter()
        .find(|p| p.0 == id)
}

#[derive(Default, Clone, Copy)]
struct Site {
    version: u32,
    taken: [u16; 2],
    share: Option<u8>,
    // Hundredths awaiting payment, separate for wood and ore.
    carry: [u8; 2],
}

#[derive(Default)]
struct Ledger {
    sites: BTreeMap<u16, Site>,
    inventory: BTreeMap<ActorId, [u16; 2]>,
    last: BTreeMap<ActorId, Receipt>,
}

impl Ledger {
    fn apply(&mut self, actor: ActorId, plot: Plot, version: u32, kind: u8, amount: u8) -> bool {
        let (id, owner, private, _, wood, ore, _) = plot;
        let mut site = self.sites.get(&id).copied().unwrap_or_default();
        if site.version != version || version == u32::MAX {
            return false;
        }
        match kind {
            0 | 1 => {
                let k = kind as usize;
                let n = amount as u16;
                if n == 0 || n > 10 || site.taken[k] + n > [wood, ore][k] {
                    return false;
                }
                let mut cut = 0;
                if private && owner != actor {
                    let Some(rate) = site.share else { return false };
                    let scaled = n * rate as u16 + site.carry[k] as u16;
                    cut = scaled / 100;
                    site.carry[k] = (scaled % 100) as u8;
                    self.inventory.entry(owner).or_default()[k] += cut;
                }
                self.inventory.entry(actor).or_default()[k] += n - cut;
                site.taken[k] += n;
            }
            2 | 3 if private && actor == owner => {
                site.share = match (kind, amount) {
                    (2, 0..=99) => Some(amount),
                    (3, 0) => None,
                    _ => return false,
                };
            }
            _ => return false,
        }
        site.version += 1;
        self.sites.insert(id, site);
        self.last.insert(actor, (id, version, kind, amount));
        true
    }
}

pub struct Depot {
    land: ActorId,
    countries: [cell::RefCell<Ledger>; 2],
}
#[program]
impl Depot {
    pub fn new(land: ActorId) -> Self {
        assert_ne!(land, ActorId::zero());
        Self {
            land,
            countries: Default::default(),
        }
    }
    pub fn gather(&self) -> Gather<'_> {
        Gather(self)
    }
}

pub struct Gather<'a>(&'a Depot);
#[service]
impl Gather<'_> {
    #[export]
    pub fn stock(
        &self,
        country: u8,
        actor: ActorId,
    ) -> (
        ActorId,
        [u16; 2],
        Vec<(u16, u32, [u16; 2], Option<u8>, [u8; 2])>,
        Option<(u16, u32, u8, u8)>,
    ) {
        let ledger = self.0.countries[country as usize].borrow();
        (
            self.0.land,
            ledger.inventory.get(&actor).copied().unwrap_or_default(),
            ledger
                .sites
                .iter()
                .map(|(&id, s)| (id, s.version, s.taken, s.share, s.carry))
                .collect(),
            ledger.last.get(&actor).copied(),
        )
    }

    #[export]
    pub async fn act(
        &mut self,
        country: u8,
        id: u16,
        version: u32,
        kind: u8,
        amount: u8,
    ) -> CommandReply<bool> {
        let actor = msg::source();
        let value = msg::value();
        if country >= 2 || value != 0 {
            return CommandReply::new(false).with_value(value);
        }
        let Some(plot) = read_plot(self.0.land, country, id).await else {
            return CommandReply::new(false);
        };
        // Recheck version, permissions and quantity after the asynchronous read.
        CommandReply::new(
            self.0.countries[country as usize]
                .borrow_mut()
                .apply(actor, plot, version, kind, amount),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn last_unit_has_one_winner_and_public_access_cannot_change() {
        let mut ledger = Ledger::default();
        let a = ActorId::from([1; 32]);
        let b = ActorId::from([2; 32]);
        let plot = (1, a, false, 1, 0, 1, 1);
        assert!(!ledger.apply(a, plot, 0, 3, 0));
        assert!(!ledger.apply(a, plot, 0, 2, 50));
        assert!(!ledger.apply(a, plot, 0, 0, 1));
        assert!(ledger.apply(b, plot, 0, 1, 1));
        assert!(!ledger.apply(a, plot, 0, 1, 1));
        assert!(!ledger.apply(b, plot, 1, 1, 1));
        assert_eq!(ledger.inventory[&b], [0, 1]);
        assert_eq!(ledger.inventory.len(), 1);
    }
    #[test]
    fn stale_permissions_and_replays_never_credit_inventory() {
        let mut ledger = Ledger::default();
        let a = ActorId::from([1; 32]);
        let b = ActorId::from([2; 32]);
        let plot = (5, a, true, 1, 21, 2, 1);
        assert!(!ledger.apply(b, plot, 0, 0, 10));
        assert!(!ledger.apply(b, plot, 0, 2, 0));
        assert!(!ledger.apply(a, plot, 0, 2, 100));
        assert!(ledger.apply(a, plot, 0, 2, 20));
        assert!(!ledger.apply(b, plot, 1, 0, 11));
        assert!(!ledger.apply(b, plot, 1, 0, 0));
        assert!(ledger.apply(b, plot, 1, 0, 10));
        assert_eq!(ledger.inventory[&a], [2, 0]);
        assert_eq!(ledger.inventory[&b], [8, 0]);
        assert!(!ledger.apply(b, plot, 1, 0, 10));
        for v in 2..12 {
            assert!(ledger.apply(b, plot, v, 0, 1));
        }
        assert!(ledger.apply(a, plot, 12, 3, 0));
        assert!(!ledger.apply(b, plot, 12, 0, 1));
        assert!(!ledger.apply(b, plot, 13, 0, 1));
        assert!(ledger.apply(a, plot, 13, 0, 1));
        assert_eq!(ledger.inventory[&a], [5, 0]);
        assert_eq!(ledger.inventory[&b], [16, 0]);
        assert_eq!(ledger.sites[&5].taken, [21, 0]);
    }
}
