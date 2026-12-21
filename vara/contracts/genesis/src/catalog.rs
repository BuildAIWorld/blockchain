// Catalog v1. All references are local to this world, issuer 0.
use super::*;
type Hash = [u8; 32];
type Key = (u32, u32); // category, type
type Edition = (u32, Hash);
type Publication = (Hash, ActorId, u32, u32); // digest, publisher, grant, block
pub(super) const PERSON: u32 = 1;
pub(super) const LAST_RESERVED: u32 = 9;

// Canonical revision-zero descriptors, independent of renderer updates.
// ID, silhouette, coat, trim, hair, skin index. The index is part of the hash.
const ORIGINALS: [&[u8]; MODEL_COUNT as usize] = [
    b"MAW/person/v1/1/ranger/ef8845/37dfbc/653735/0",
    b"MAW/person/v1/2/pilot/235079/f69f49/3c252f/2",
    b"MAW/person/v1/3/hood/20785d/cad756/f2b453/1",
    b"MAW/person/v1/4/straw/5b94bd/ffe394/8d4934/0",
    b"MAW/person/v1/5/lamp/ac523a/ffd34b/4c3638/3",
    b"MAW/person/v1/6/smith/794337/87ddda/251f30/1",
    b"MAW/person/v1/7/captain/203962/f9e0a4/76442d/2",
    b"MAW/person/v1/8/scholar/8056a3/f8c074/dedce3/0",
    b"MAW/person/v1/9/turban/1a94a4/ffb638/291e35/3",
    b"MAW/person/v1/10/winter/4881c0/e1f6ff/7a3524/1",
    b"MAW/person/v1/11/plume/4c5a44/e04944/e8d9b0/2",
    b"MAW/person/v1/12/visor/303b5e/7cfaff/dfeaff/0",
    b"MAW/person/v1/13/braid/c25038/ffd56a/603228/2",
    b"MAW/person/v1/14/pony/4f77a1/ff9293/211d34/1",
    b"MAW/person/v1/15/fox/477553/ffc585/cd6237/0",
    b"MAW/person/v1/16/bonnet/dd7561/ffe8c1/9b532a/3",
    b"MAW/person/v1/17/goggles/4d6175/feba42/7d3b22/1",
    b"MAW/person/v1/18/buns/ab4442/ffd173/291b29/0",
    b"MAW/person/v1/19/beret/134872/fafffc/f9c05d/2",
    b"MAW/person/v1/20/mage/58448c/8ee8fc/dec9ff/1",
    b"MAW/person/v1/21/diadem/127481/ffd882/302240/3",
    b"MAW/person/v1/22/ears/4674a8/e5f4ff/81353c/0",
    b"MAW/person/v1/23/veil/802f57/ff904c/15192a/2",
    b"MAW/person/v1/24/comms/e3eef3/fc5981/3ac1c9/1",
];
pub(super) fn original(id: u32) -> Option<Hash> {
    ORIGINALS
        .get(id.checked_sub(1)? as usize)
        .map(|row| Blake2s256::digest(row).into())
}

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
struct Namespace {
    publisher: ActorId,
    grant: u32,
    // Dense IDs. Index 0 is type 1, index 0 within a type is revision 1.
    types: Vec<Vec<Publication>>,
}

#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Catalog {
    last: u32,
    namespaces: BTreeMap<u32, Namespace>,
}
impl Default for Catalog {
    fn default() -> Self {
        let mut namespaces = BTreeMap::new();
        namespaces.insert(
            PERSON,
            Namespace {
                types: vec![vec![]; MODEL_COUNT as usize],
                ..Default::default()
            },
        );
        Self {
            last: LAST_RESERVED,
            namespaces,
        }
    }
}
impl Catalog {
    fn namespace(&self, category: u32) -> Option<(ActorId, u32, u32)> {
        self.namespaces
            .get(&category)
            .map(|n| (n.publisher, n.grant, n.types.len() as u32))
    }
    pub(super) fn authorize(&mut self, category: u32, expected: u32, publisher: ActorId) -> bool {
        if let Some(n) = self.namespaces.get_mut(&category) {
            if n.grant != expected || n.publisher == publisher {
                return false;
            }
            let Some(next) = expected.checked_add(1) else {
                return false;
            };
            n.grant = next;
            n.publisher = publisher;
        } else {
            if self.last.checked_add(1) != Some(category)
                || expected != 0
                || publisher == ActorId::zero()
            {
                return false;
            }
            self.namespaces.insert(
                category,
                Namespace {
                    publisher,
                    grant: 1,
                    types: vec![],
                },
            );
            self.last = category;
        }
        true
    }
    fn versions(&self, key: Key) -> Option<&[Publication]> {
        self.namespaces
            .get(&key.0)?
            .types
            .get(key.1.checked_sub(1)? as usize)
            .map(Vec::as_slice)
    }
    // Revision zero was published by the code itself, without a wallet.
    pub(super) fn edition(&self, key: Key, revision: u32) -> Option<Publication> {
        if key.0 == PERSON && (1..=MODEL_COUNT).contains(&key.1) && revision == 0 {
            Some((original(key.1)?, ActorId::zero(), 0, 0))
        } else {
            self.versions(key)?
                .get(revision.checked_sub(1)? as usize)
                .copied()
        }
    }
    pub(super) fn current(&self, key: Key) -> Option<Edition> {
        let revision = self.versions(key)?.len() as u32;
        self.edition(key, revision).map(|row| (revision, row.0))
    }
    // Only the registry can fill a bootstrap slot. Later programs must
    // work even if an earlier approved issuer is never deployed.
    pub(super) fn bootstrap(&mut self, root: ActorId, number: u32, hash: Hash, now: u32) -> bool {
        let Some(n) = self.namespaces.get_mut(&10) else {
            return false;
        };
        if !(1..=32).contains(&number)
            || hash == [0; 32]
            || root == ActorId::zero()
            || n.publisher != root
            || n.grant != 1
        {
            return false;
        }
        if n.types.len() < number as usize {
            n.types.resize_with(number as usize, Vec::new)
        }
        let row = &mut n.types[number as usize - 1];
        if let Some(old) = row.first() {
            return old.0 == hash;
        }
        row.push((hash, root, 1, now));
        true
    }
    fn publish(
        &mut self,
        who: ActorId,
        grant: u32,
        key: Key,
        parent: Option<u32>,
        hash: Hash,
        now: u32,
    ) -> bool {
        let Some(n) = self.namespaces.get_mut(&key.0) else {
            return false;
        };
        if who == ActorId::zero() || n.publisher != who || n.grant != grant || hash == [0; 32] {
            return false;
        }
        let row = (hash, who, grant, now);
        let Some(index) = key.1.checked_sub(1) else {
            return false;
        };
        if let Some(prev) = parent {
            let Some(history) = n.types.get_mut(index as usize) else {
                return false;
            };
            if prev == u32::MAX
                || history.len() != prev as usize
                || (prev == 0 && key.0 == PERSON && original(key.1) == Some(hash))
                || history.last().is_some_and(|old| old.0 == hash)
            {
                return false;
            }
            history.push(row);
        } else {
            if n.types.len() != index as usize {
                return false;
            }
            n.types.push(vec![row]);
        }
        true
    }
}

pub struct WorldCatalog<'a>(pub(super) &'a Genesis);
#[service]
impl WorldCatalog<'_> {
    #[export]
    pub fn catalog_info(&self) -> (([u8; 32], ActorId), u16, u32, u32) {
        (
            self.0.world,
            protocol::MODEL_VERSION,
            MODEL_COUNT,
            self.0.state.borrow().catalog.last,
        )
    }
    #[export]
    pub fn namespace(&self, category: u32) -> Option<(ActorId, u32, u32)> {
        self.0.state.borrow().catalog.namespace(category)
    }
    #[export]
    pub fn type_at(&self, category: u32, number: u32) -> Option<(u32, [u8; 32])> {
        self.0.state.borrow().catalog.current((category, number))
    }
    #[export]
    pub fn edition_of(
        &self,
        category: u32,
        number: u32,
        revision: u32,
    ) -> Option<([u8; 32], ActorId, u32, u32)> {
        self.0
            .state
            .borrow()
            .catalog
            .edition((category, number), revision)
    }
    #[export]
    pub fn birth_edition(&self, token: u64) -> Option<(u32, u32, [u8; 32])> {
        let s = self.0.state.borrow();
        let (_, record, rev) = s.people.records.get(&token)?;
        let model = record.6;
        s.catalog
            .edition((PERSON, model), *rev)
            .map(|row| (model, *rev, row.0))
    }
    #[export]
    pub fn authorize_publisher(
        &mut self,
        category: u32,
        expected: u32,
        publisher: ActorId,
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let caller = msg::source();
        cfg!(feature = "rehearsal")
            && self.0.binding.active(scope)
            && s.lifecycle.phase(exec::block_height()) == 0
            && caller != ActorId::zero()
            && caller == s.lifecycle.governance
            && (publisher == ActorId::zero()
                || ![
                    caller,
                    s.lifecycle.emergency,
                    self.0.developer,
                    self.0.world.1,
                    self.0.birth,
                    self.0.binding.status().0,
                ]
                .contains(&publisher))
            && s.catalog.authorize(category, expected, publisher)
    }
    #[export]
    pub fn publish(
        &mut self,
        category: u32,
        grant: u32,
        number: u32,
        parent: Option<u32>,
        hash: [u8; 32],
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        if !self.0.binding.active(scope) || s.lifecycle.phase(exec::block_height()) != 0 {
            return false;
        }
        if !cfg!(feature = "rehearsal") && category == 10 {
            return grant == 1
                && parent.is_none()
                && s.catalog
                    .bootstrap(msg::source(), number, hash, exec::block_height());
        }
        s.catalog.publish(
            msg::source(),
            grant,
            (category, number),
            parent,
            hash,
            exec::block_height(),
        )
    }
    #[export]
    pub fn enroll_edition(
        &mut self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
        revision: u32,
        digest: [u8; 32],
    ) -> bool {
        self.0.register_birth(
            who,
            message,
            nonce,
            tile,
            name,
            model,
            gender,
            quoted,
            valid_before,
            scope,
            (revision, digest),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const AUTHOR: ActorId = ActorId::new([7; 32]);
    const OTHER: ActorId = ActorId::new([8; 32]);

    #[test]
    fn namespace_and_grant_cannot_be_reused() {
        let mut c = Catalog::default();
        assert!(!c.authorize(2, 0, AUTHOR));
        assert!(!c.authorize(11, 0, AUTHOR));
        assert!(!c.authorize(10, 0, ActorId::zero()));
        assert!(c.authorize(10, 0, OTHER));
        assert!(c.authorize(PERSON, 0, AUTHOR));
        assert!(!c.authorize(PERSON, 0, OTHER));
        assert!(!c.publish(OTHER, 1, (PERSON, 25), None, [1; 32], 2));
        assert!(!c.publish(AUTHOR, 1, (10, 1), None, [1; 32], 2));
        assert!(c.authorize(PERSON, 1, ActorId::zero()));
        assert!(c.authorize(PERSON, 2, AUTHOR));
        assert!(!c.publish(AUTHOR, 1, (PERSON, 25), None, [1; 32], 3));
        assert!(c.publish(AUTHOR, 3, (PERSON, 25), None, [1; 32], 3));
        assert_eq!(c.edition((PERSON, 25), 1), Some(([1; 32], AUTHOR, 3, 3)));
        c.namespaces.get_mut(&PERSON).unwrap().grant = u32::MAX;
        assert!(!c.authorize(PERSON, u32::MAX, OTHER));
        c.last = u32::MAX;
        assert!(!c.authorize(0, 0, OTHER));
    }

    #[test]
    fn bootstrap_slots_are_independent_and_replay_does_not_republish() {
        let mut c = Catalog::default();
        assert!(c.authorize(10, 0, AUTHOR));
        assert!(!c.bootstrap(OTHER, 2, [1; 32], 1));
        assert!(!c.bootstrap(AUTHOR, 33, [1; 32], 1));
        assert!(c.bootstrap(AUTHOR, 2, [1; 32], 2));
        assert_eq!(c.current((10, 1)), None);
        assert!(c.bootstrap(AUTHOR, 2, [1; 32], 3));
        assert!(!c.bootstrap(AUTHOR, 2, [2; 32], 4));
        assert!(c.bootstrap(AUTHOR, 1, [2; 32], 5));
        assert_eq!(c.edition((10, 2), 1), Some(([1; 32], AUTHOR, 1, 2)));
    }

    #[test]
    fn revisions_are_append_only_and_included_in_checkpoints() {
        let mut m = Matrix::create([1; 32]);
        let world = ([8; 32], OTHER);
        let initial = m.checkpoint(world).unwrap();
        assert!(m.catalog.authorize(PERSON, 0, AUTHOR));
        let granted = m.checkpoint(world).unwrap();
        assert_ne!(initial, granted);
        let c = &mut m.catalog;
        for id in [0, 19, 26, u32::MAX] {
            assert!(!c.publish(AUTHOR, 1, (PERSON, id), None, [1; 32], 4));
        }
        let key = (PERSON, 19);
        let baseline = original(19).unwrap();
        assert_ne!(baseline, [0; 32]);
        assert_eq!(c.current(key), Some((0, baseline)));
        assert!(!c.publish(AUTHOR, 1, key, Some(0), baseline, 4));
        assert!(c.publish(AUTHOR, 1, key, Some(0), [1; 32], 4));
        assert!(!c.publish(AUTHOR, 1, key, Some(0), [2; 32], 5));
        assert!(!c.publish(AUTHOR, 1, key, Some(1), [1; 32], 5));
        assert!(!c.publish(AUTHOR, 1, key, Some(1), [0; 32], 5));
        assert!(c.publish(AUTHOR, 1, key, Some(1), [2; 32], 5));
        assert_eq!(c.edition(key, 0), Some((baseline, ActorId::zero(), 0, 0)));
        assert_eq!(c.edition(key, 1), Some(([1; 32], AUTHOR, 1, 4)));
        assert_eq!(c.current(key), Some((2, [2; 32])));
        assert_eq!(c.edition((PERSON, 25), 0), None);
        assert_eq!(c.namespace(PERSON), Some((AUTHOR, 1, 24)));
        assert_ne!(granted, m.checkpoint(world).unwrap());
    }

    #[test]
    fn birth_preserves_accepted_edition_and_missing_history_blocks_archive() {
        let mut m = Matrix::create([1; 32]);
        let site = *m
            .plots
            .iter()
            .find(|(_, p)| is_plain(p.elevation))
            .unwrap()
            .0;
        let key = (PERSON, 25);
        assert!(m.catalog.authorize(PERSON, 0, AUTHOR));
        assert!(m.catalog.publish(AUTHOR, 1, key, None, [1; 32], 4));
        assert!(m.enroll(
            OTHER,
            1,
            (0, site, 5, 6000, MessageId::zero(), "星辰".into(), 25, 0)
        ));
        assert!(m.catalog.publish(AUTHOR, 1, key, Some(1), [2; 32], 6));
        assert_eq!(m.people.records[&1].2, 1);
        let world = ([8; 32], AUTHOR);
        assert!(m.checkpoint(world).is_some());
        m.people.records.get_mut(&1).unwrap().2 = 3;
        assert!(m.checkpoint(world).is_none());
    }
}

#[cfg(test)]
impl Catalog {
    pub(super) fn test_tool(&mut self, publisher: ActorId) {
        assert!(self.authorize(10, 0, publisher));
        assert!(self.publish(publisher, 1, (10, 1), None, [1; 32], 1));
    }
}
