// Admission is append-only. Only the ledger's acceptance height changes spending
// authority. Anyone can repeat a lost delivery, never choose its destination.
use super::*;
const PUBLISH: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x61, 0x41, 0xa8, 0xab, 0x75, 0x99, 0x42, 0x4b, 6, 0, 0, 0,
];
// Code, immutable edition manifest, input lots, lifetime cap.
pub(super) type Entry = (Hash, Hash, [u64; 2], u64);
pub(super) fn world_salt(
    nonce: Hash,
    network: Hash,
    codes: [Hash; 3],
    project: ActorId,
    roles: (ActorId, ActorId),
    list: &[Entry],
    charter: Option<governance::Charter>,
) -> Hash {
    Blake2b::<U32>::digest(
        (
            b"MAW/World/v2",
            nonce,
            network,
            codes,
            project,
            roles,
            list,
            charter,
        )
            .encode(),
    )
    .into()
}
pub(super) fn initial(
    ledger: ActorId,
    codes: &[Hash; 3],
    entries: &[Entry],
) -> Option<Vec<Proposal>> {
    let mut result = Vec::new();
    for (i, &(code, manifest, cost, cap)) in entries.iter().enumerate() {
        if code == [0; 32]
            || codes.contains(&code)
            || manifest == [0; 32]
            || cost == [0; 2]
            || cap == 0
            || entries[..i].iter().any(|e| e.1 == manifest)
        {
            return None;
        }
        let n = u32::try_from(i + 1).ok()?;
        let salt: Hash = Blake2b::<U32>::digest((b"MAW/Issuer/v1", ledger, n).encode()).into();
        result.push((
            code,
            salt,
            address(code, salt),
            (10, n, 1),
            cost,
            cap,
            false,
            false,
        ));
    }
    Some(result)
}

const INSTALL: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xde, 0xcd, 0x38, 0xbd, 0xc9, 0x1c, 0x83, 0x66, 0x00, 0x00, 0x00, 0x00,
];
pub(super) type Proposal = (
    [u8; 32],
    [u8; 32],
    ActorId,
    (u32, u32, u32),
    [u64; 2],
    u64,
    bool,
    bool,
);
pub struct Admission<'a>(pub(super) &'a WorldRegistry);
fn index(id: u64) -> Option<usize> {
    usize::try_from(id.checked_sub(1)?).ok()
}
impl Admission<'_> {
    fn governance(&self) -> bool {
        msg::source() != ActorId::zero()
            && msg::source() == self.0.roles.1
            && self.0.proofs.borrow().since != 0
    }
    pub(super) fn send(&self, id: u64, p: Proposal) -> bool {
        if self.0.proofs.borrow().since == 0 || (!p.6 && !p.7) {
            return false;
        }
        // Same sender and destination. If either message is lost, relay
        // retries the same edition and grant without creating a new budget.
        let polity = self.0.polity.borrow();
        let mut deadline = u32::MAX;
        let mut manifest = index(id).and_then(|i| self.0.bootstrap.get(i)).map(|e| e.1);
        if let Some(g) = polity.as_ref() {
            if id != 1 {
                return false;
            }
            if !p.7 {
                deadline = g.delivery;
                if exec::block_height() >= deadline {
                    return false;
                }
                manifest = Some(g.manifest);
            }
        }
        if let Some(digest) = manifest {
            let mut publication = PUBLISH.to_vec();
            (10u32, 1u32, p.3.1, None::<u32>, digest, (0u32, 1u32)).encode_to(&mut publication);
            if msg::send_bytes_with_gas(self.0.members[0], publication, 6_000_000_000, 0).is_err() {
                return false;
            }
        }
        let mut data = INSTALL.to_vec();
        (id, (p.2, p.3, p.4, p.5), p.7, deadline).encode_to(&mut data);
        msg::send_bytes_with_gas(self.0.members[0], data, 12_000_000_000, 0).is_ok()
    }
}
#[service]
impl Admission<'_> {
    #[export]
    pub fn nominate(
        &mut self,
        id: u64,
        code: [u8; 32],
        salt: [u8; 32],
        edition: (u32, u32, u32),
        cost: [u64; 2],
        cap: u64,
    ) -> bool {
        assert_eq!(msg::value(), 0);
        let mut list = self.0.proposals.borrow_mut();
        if !self.governance()
            || index(id) != Some(list.len())
            || code == [0; 32]
            || self.0.codes.contains(&code)
            || edition.0 <= 9
            || edition.1 == 0
            || edition.2 == 0
            || cost == [0; 2]
            || cap == 0
        {
            return false;
        }
        let actor = address(code, salt);
        if !self.0.issuers.borrow_mut().insert(actor) {
            return false;
        }
        list.push((code, salt, actor, edition, cost, cap, false, false));
        true
    }
    #[export]
    pub fn proposal(
        &self,
        id: u64,
    ) -> Option<(
        [u8; 32],
        [u8; 32],
        ActorId,
        (u32, u32, u32),
        [u64; 2],
        u64,
        bool,
        bool,
    )> {
        self.0.proposals.borrow().get(index(id)?).copied()
    }
    #[export]
    pub fn attest_issuer(&mut self, id: u64, ledger: ActorId) -> bool {
        assert_eq!(msg::value(), 0);
        let mut list = self.0.proposals.borrow_mut();
        let Some(p) = index(id).and_then(|i| list.get_mut(i)) else {
            return false;
        };
        if p.2 != msg::source() || ledger != self.0.members[0] || p.7 {
            return false;
        }
        p.6 = true;
        self.send(id, *p)
    }
    #[export]
    pub fn revoke_issuer(&mut self, id: u64) -> bool {
        assert_eq!(msg::value(), 0);
        if !self.governance() {
            return false;
        }
        let mut list = self.0.proposals.borrow_mut();
        let Some(p) = index(id).and_then(|i| list.get_mut(i)) else {
            return false;
        };
        p.7 = true;
        self.send(id, *p)
    }
    #[export]
    pub fn relay_issuer(&mut self, id: u64) -> bool {
        assert_eq!(msg::value(), 0);
        self.proposal(id).is_some_and(|p| self.send(id, p))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deployment_binds_recipes_and_actor_ids_without_authorizing_wallets() {
        let entry = ([5; 32], [6; 32], [2, 0], 20);
        let codes = [[1; 32], [2; 32], [3; 32]];
        let salt = |entries: &[Entry]| {
            world_salt(
                [1; 32],
                [2; 32],
                codes,
                ActorId::new([7; 32]),
                Default::default(),
                entries,
                None,
            )
        };
        let root = address(codes[2], salt(&[entry]));
        {
            let mut changed = entry;
            changed.3 += 1;
            assert_ne!(address(codes[2], salt(&[changed])), root);
        }
        assert_ne!(address(codes[2], salt(&[])), root);
        let ledger = address(codes[0], salt(&[entry]));
        let p = initial(ledger, &codes, &[entry]).unwrap()[0];
        assert_eq!(p.2, address(entry.0, p.1));
        assert_eq!(
            (p.3, p.4, p.5, p.6, p.7),
            ((10, 1, 1), [2, 0], 20, false, false)
        );
        assert_ne!(p.2, initial(root, &codes, &[entry]).unwrap()[0].2);
        assert!(initial(ledger, &codes, &[entry, entry]).is_none());
        for bad in [
            (codes[1], entry.1, entry.2, 1),
            (entry.0, [0; 32], entry.2, 1),
            (entry.0, entry.1, [0; 2], 1),
            (entry.0, entry.1, entry.2, 0),
        ] {
            assert!(initial(ledger, &codes, &[bad]).is_none());
        }
    }
}
