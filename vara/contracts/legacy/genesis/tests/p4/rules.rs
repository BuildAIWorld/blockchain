// One world's rule history. Amounts are raw base units. All numbers in this
// test fixture, including the notice period, are deliberately illustrative.
use std::collections::BTreeMap;
type Height = u64;
type Amount = u128;
type Wallet = u32;
type OrderId = (Wallet, u128);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Authority {
    Governance,
    Emergency,
    Project,
    Country,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Terms {
    transfer: Amount,
    exploration: Amount,
    lifetime: Height,
}

#[derive(Clone, Copy)]
struct Version {
    id: u32,
    start: Height,
    terms: Terms,
}

const INITIAL: Terms = Terms {
    transfer: 100,
    exploration: 1,
    lifetime: 30,
};
const NEXT: Terms = Terms {
    transfer: 150,
    exploration: 2,
    lifetime: 10,
};

struct Schedule {
    voting: bool,
    versions: BTreeMap<Height, Version>,
}

impl Schedule {
    fn genesis() -> Self {
        Self {
            voting: false,
            versions: BTreeMap::from([(
                0,
                Version {
                    id: 1,
                    start: 0,
                    terms: INITIAL,
                },
            )]),
        }
    }

    fn active(&self, now: Height) -> Version {
        *self.versions.range(..=now).next_back().expect("genesis").1
    }

    // No proposal field can replace the project, revenue rule, bounds or delay.
    fn schedule(
        &mut self,
        caller: Authority,
        now: Height,
        parent: u32,
        start: Height,
        terms: Terms,
    ) -> bool {
        let last = self.versions.last_key_value().unwrap().1;
        let Some(id) = last.id.checked_add(1) else {
            return false;
        };
        if !self.voting
            || caller != Authority::Governance
            || parent != last.id
            || start <= last.start
            || start.checked_sub(now).is_none_or(|n| n < 10)
            || !(50..=200).contains(&terms.transfer)
            || terms.transfer % 2 != 0
            || !(1..=4).contains(&terms.exploration)
            || !(5..=60).contains(&terms.lifetime)
        {
            return false;
        }
        self.versions.insert(start, Version { id, start, terms });
        true
    }
}

#[derive(Clone, Copy, Debug)]
enum Action {
    Transfer,
    Explore(u8),
}

#[derive(Clone, Copy)]
struct Quote {
    version: u32,
    expires: Height,
    action: Action,
}

#[derive(Debug, PartialEq, Eq)]
struct Split {
    project: Amount,
    locked: Amount,
    refund: Amount,
}

#[derive(Clone, Copy)]
struct Accepted {
    version: u32,
    unit: Amount,
    count: u8,
    action: Action,
    paid: Amount,
    end: Height,
}

enum Record {
    Rejected,
    Pending(Accepted),
    Closed(Accepted, Split),
}
#[derive(Default)]
struct Book(BTreeMap<OrderId, Record>);

impl Book {
    // A rejected attached payment gets its own return instruction. Reuse of a
    // nonce cannot replace or settle an earlier order. Gas is outside this model.
    fn admit(
        &mut self,
        id: OrderId,
        now: Height,
        schedule: &Schedule,
        q: Quote,
        attached: Amount,
    ) -> Result<(), Amount> {
        if id.1 == 0 || self.0.contains_key(&id) {
            return Err(attached);
        }
        self.0.insert(id, Record::Rejected);
        let version = schedule.active(now);
        if now >= q.expires || q.version != version.id {
            return Err(attached);
        }
        let (unit, count) = match q.action {
            Action::Transfer => (version.terms.transfer, 1),
            Action::Explore(n @ 1..=4) => (version.terms.exploration, n),
            _ => return Err(attached),
        };
        let end = now.checked_add(version.terms.lifetime).ok_or(attached)?;
        if unit.checked_mul(count.into()) != Some(attached) {
            return Err(attached);
        }
        self.0.insert(
            id,
            Record::Pending(Accepted {
                version: version.id,
                unit,
                count,
                action: q.action,
                paid: attached,
                end,
            }),
        );
        Ok(())
    }

    // The number of successful units is the result of authenticated business
    // logic. A timeout/decline is zero. No current fee schedule is consulted.
    fn close(&mut self, id: OrderId, now: Height, units: u8) -> bool {
        let Some(Record::Pending(snapshot)) = self.0.get(&id) else {
            return false;
        };
        let s = *snapshot;
        if units > s.count || (now >= s.end && units > 0) {
            return false;
        }
        let charged = s.unit * u128::from(units);
        let project = match s.action {
            Action::Transfer => charged / 2,
            Action::Explore(_) => 0,
        };
        self.0.insert(
            id,
            Record::Closed(
                s,
                Split {
                    project,
                    locked: charged - project,
                    refund: s.paid - charged,
                },
            ),
        );
        true
    }
}

fn changed() -> Schedule {
    let mut s = Schedule::genesis();
    s.voting = true;
    assert!(s.schedule(Authority::Governance, 90, 1, 100, NEXT));
    s
}
const OFFER: Quote = Quote {
    version: 1,
    expires: 120,
    action: Action::Transfer,
};

#[test]
fn bounds_authority_notice_and_history_are_enforced() {
    let mut s = Schedule::genesis();
    assert!(!s.schedule(Authority::Governance, 90, 1, 100, NEXT));
    s.voting = true;
    for role in [Authority::Emergency, Authority::Project, Authority::Country] {
        assert!(!s.schedule(role, 90, 1, 100, NEXT));
    }
    for invalid in [
        Terms {
            transfer: 201,
            ..NEXT
        },
        Terms {
            transfer: 101,
            ..NEXT
        },
        Terms {
            exploration: 0,
            ..NEXT
        },
        Terms {
            lifetime: 61,
            ..NEXT
        },
    ] {
        assert!(!s.schedule(Authority::Governance, 90, 1, 100, invalid));
    }
    assert!(!s.schedule(Authority::Governance, 91, 1, 100, NEXT));
    assert!(s.schedule(Authority::Governance, 90, 1, 100, NEXT));
    assert!(!s.schedule(Authority::Governance, 90, 2, 100, INITIAL));
    assert!(!s.schedule(Authority::Governance, 100, 1, 110, INITIAL));
    assert!(s.schedule(Authority::Governance, 100, 2, 110, INITIAL));
    assert_eq!(s.active(99).terms, INITIAL);
    assert_eq!(s.active(100).start, 100);
    assert_eq!(s.active(109).terms, NEXT);
    assert_eq!(s.active(110).id, 3);
    assert_eq!(
        Book::default().admit((42, 1), 110, &s, OFFER, 100),
        Err(100)
    );
}

#[test]
fn signing_before_activation_does_not_reserve_a_price() {
    let s = changed();
    let mut book = Book::default();
    for at in [100, 101] {
        let id = (42, at as u128);
        assert_eq!(book.admit(id, at, &s, OFFER, 100), Err(100));
        assert!(!book.close(id, at, 1));
        assert_eq!(
            book.admit(
                id,
                at,
                &s,
                Quote {
                    version: 2,
                    ..OFFER
                },
                150
            ),
            Err(150)
        );
    }
    let updated = Quote {
        version: 2,
        ..OFFER
    };
    assert_eq!(book.admit((42, 3), 101, &s, updated, 100), Err(100));

    assert_eq!(book.admit((42, 5), 101, &s, updated, 150), Ok(()));
    assert!(!book.close((42, 5), 111, 1));
    assert!(book.close((42, 5), 111, 0));
    let Record::Closed(_, split) = &book.0[&(42, 5)] else {
        panic!()
    };
    assert_eq!(split.refund, 150);
    assert_eq!(book.admit((42, 4), 120, &s, updated, 150), Err(150));
}

#[test]
fn old_transfer_and_partial_discovery_settle_once_under_original_terms() {
    let s = changed();
    let mut book = Book::default();
    for (payer, action, paid) in [(42, Action::Transfer, 100), (43, Action::Explore(4), 4)] {
        let id = (payer, 1);
        book.admit(id, 99, &s, Quote { action, ..OFFER }, paid)
            .unwrap();
        assert_eq!(book.admit(id, 101, &s, OFFER, paid), Err(paid));
        assert!(book.close(id, 112, if payer == 42 { 1 } else { 3 }));
        assert!(!book.close(id, 113, 0));
        let Record::Closed(snapshot, split) = &book.0[&id] else {
            panic!()
        };
        assert_eq!((snapshot.version, snapshot.end), (1, 129));
        assert_eq!(split.refund + split.project + split.locked, paid);
        assert_eq!(
            *split,
            if payer == 42 {
                Split {
                    project: 50,
                    locked: 50,
                    refund: 0,
                }
            } else {
                Split {
                    project: 0,
                    locked: 3,
                    refund: 1,
                }
            }
        );
    }
}
