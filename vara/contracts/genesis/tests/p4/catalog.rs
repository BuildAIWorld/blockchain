// Host-only world fixture. Actor and resident IDs stand for authenticated,
// world-scoped identities. Fees, settlement and governance are separate tests.
use std::collections::BTreeMap;

type Actor = u64;
type Resident = u64;
type Hash = [u8; 32];
type Edition = (u32, u32); // type number and presentation revision

#[derive(Clone, Copy)]
struct Instance {
    issued_as: Edition,
    holder: Resident,
}

struct Collection {
    publisher: Actor,
    issuer: Actor,
    // Original physical class is outside presentation updates.
    types: BTreeMap<u32, (u32, u32)>, // physical class, latest revision
    history: BTreeMap<Edition, Hash>,
    issued: BTreeMap<u64, Instance>,
    serial: u64,
}

impl Collection {
    fn new(publisher: Actor, issuer: Actor) -> Self {
        Self {
            publisher,
            issuer,
            types: BTreeMap::new(),
            history: BTreeMap::new(),
            issued: BTreeMap::new(),
            serial: 0,
        }
    }

    fn add_type(&mut self, sender: Actor, number: u32, class: u32, hash: Hash) -> bool {
        // The fixture's world recognizes two fixed physical classes.
        if sender != self.publisher
            || !matches!(class, 1 | 2)
            || hash == [0; 32]
            || self
                .types
                .keys()
                .next_back()
                .copied()
                .unwrap_or(0)
                .checked_add(1)
                != Some(number)
        {
            return false;
        }
        self.types.insert(number, (class, 1));
        self.history.insert((number, 1), hash);
        true
    }

    fn publish(&mut self, sender: Actor, (number, parent): Edition, hash: Hash) -> bool {
        let Some((_, current)) = self.types.get_mut(&number) else {
            return false;
        };
        let Some(next) = parent.checked_add(1) else {
            return false;
        };
        if sender != self.publisher || hash == [0; 32] || parent != *current {
            return false;
        }
        self.history.insert((number, next), hash);
        *current = next;
        true
    }

    fn issue(&mut self, sender: Actor, edition: Edition, holder: Resident) -> Option<u64> {
        if sender != self.issuer || holder == 0 || self.types.get(&edition.0)?.1 != edition.1 {
            return None;
        }
        self.serial = self.serial.checked_add(1)?;
        self.issued.insert(
            self.serial,
            Instance {
                issued_as: edition,
                holder,
            },
        );
        Some(self.serial)
    }
}

#[test]
fn terrain_types_append_without_reclassifying_revealed_land() {
    let mut terrain = Collection::new(1, 2);
    for n in 1..=10 {
        assert!(terrain.add_type(1, n, 1, [n as u8; 32]));
    }
    let first = terrain.history.clone();
    assert!(!terrain.add_type(1, 10, 2, [99; 32]));
    assert!(!terrain.add_type(1, 12, 2, [99; 32]));
    assert!(!terrain.add_type(1, 11, 3, [99; 32]));
    assert!(!terrain.add_type(2, 11, 2, [99; 32]));
    for n in 11..=20 {
        assert!(terrain.add_type(1, n, 2, [n as u8; 32]));
    }
    assert_eq!(terrain.types.len(), 20);
    for (key, hash) in first {
        assert_eq!(terrain.history[&key], hash);
        assert_eq!(terrain.types[&key.0].0, 1);
    }
    assert_eq!(terrain.serial, 0);
}

#[test]
fn appearance_revision_preserves_birth_and_does_not_mint() {
    let mut models = Collection::new(1, 2);
    for n in 1..=24 {
        assert!(models.add_type(1, n, 1, [n as u8; 32]));
    }
    let old = models.issue(2, (19, 1), 5).unwrap();
    assert!(!models.publish(2, (19, 1), [42; 32]));
    assert!(models.publish(1, (19, 1), [42; 32]));
    assert!(!models.publish(1, (19, 1), [43; 32]));
    assert!(models.add_type(1, 25, 1, [25; 32]));
    assert_eq!(models.history[&models.issued[&old].issued_as], [19; 32]);
    assert_eq!(models.history[&(19, 2)], [42; 32]);
    assert_eq!(models.types[&19], (1, 2));
    assert_eq!(models.issue(1, (19, 2), 6), None);
    assert_eq!(models.issue(2, (19, 1), 6), None);
    assert_eq!(models.issue(2, (26, 1), 6), None);
    assert_eq!(models.issue(2, (25, 1), 6), Some(2));
}

struct Passports {
    book: Collection,
    by_resident: BTreeMap<Resident, u64>,
}

impl Passports {
    fn new(publisher: Actor, issuer: Actor, cover: Hash) -> Self {
        let mut book = Collection::new(publisher, issuer);
        assert!(book.add_type(publisher, 1, 1, cover));
        Self {
            book,
            by_resident: BTreeMap::new(),
        }
    }

    fn sign(&mut self, sender: Actor, resident: Resident, cover_revision: u32) -> Option<u64> {
        if self.by_resident.contains_key(&resident) {
            return None;
        }
        let id = self.book.issue(sender, (1, cover_revision), resident)?;
        self.by_resident.insert(resident, id);
        Some(id)
    }
}

#[test]
fn passport_supply_grows_independently_of_art_and_wallet() {
    let mut a = Passports::new(1, 2, [1; 32]);
    let mut b = Passports::new(3, 4, [2; 32]);
    assert_eq!(a.sign(4, 1, 1), None);
    for resident in 1..=100 {
        assert_eq!(a.sign(2, resident, 1), Some(resident));
    }
    assert!(a.book.publish(1, (1, 1), [3; 32]));
    // A wallet change preserves the resident ID used for eligibility.
    assert_eq!(a.sign(2, 1, 2), None);
    assert_eq!(a.book.issued[&1].holder, 1);
    assert_eq!(a.book.types.len(), 1);
    assert_eq!(a.book.serial, 100);
    assert_eq!(b.sign(4, 1, 1), Some(1));
    assert_eq!(a.sign(2, 101, 2), Some(101));
    a.book.serial = u64::MAX;
    assert_eq!(a.sign(2, 102, 2), None);
    assert!(!a.by_resident.contains_key(&102));
}
