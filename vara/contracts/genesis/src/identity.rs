// World-scoped identity. A proof confirms control to one audience, never an
// authorization to spend, issue an asset, vote or sign for another account.
use super::*;
type World = ([u8; 32], ActorId);
pub type ResidentRef = (World, u32, u64, u64);
pub type Proof = (ActorId, [u8; 32], u32, MessageId); // audience, challenge, exclusive expiry, grant
pub const MAX_PROOF_BLOCKS: u32 = 120;
pub const EXPLORATION: u8 = 1;
pub const ESTATE: u8 = 2;
pub const PROTECTION: u8 = 4;
pub const HANDOVER: u8 = 8;

// Dense, one-based, never deleted. Small pages keep append costs bounded by
// a page plus the page directory, without a separate tree per record type.
#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Log<T> {
    pages: Vec<Vec<T>>,
    len: u64,
}
impl<T> Default for Log<T> {
    fn default() -> Self {
        Self {
            pages: vec![],
            len: 0,
        }
    }
}
impl<T> Log<T> {
    const PAGE: u64 = 64;
    pub fn len(&self) -> u64 {
        self.len
    }
    fn offset(id: u64) -> Option<(usize, usize)> {
        let n = id.checked_sub(1)?;
        Some((
            usize::try_from(n / Self::PAGE).ok()?,
            (n % Self::PAGE) as usize,
        ))
    }
    pub fn get(&self, id: u64) -> Option<&T> {
        let (page, row) = Self::offset(id)?;
        self.pages.get(page)?.get(row)
    }
    pub fn get_mut(&mut self, id: u64) -> Option<&mut T> {
        let (page, row) = Self::offset(id)?;
        self.pages.get_mut(page)?.get_mut(row)
    }
    pub fn push(&mut self, record: T) -> u64 {
        self.len = self.len.checked_add(1).expect("log full");
        if (self.len - 1) % Self::PAGE == 0 {
            self.pages.push(Vec::new())
        }
        self.pages.last_mut().unwrap().push(record);
        self.len
    }
}
#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Control {
    pub last_order: u64,
    // Entry i established version i+2. Version 1 always refers to the birth record.
    // Each entry stores the global transfer index, ticket, payer nonce and protection revision.
    pub changes: Vec<(u64, u64, u128, u64)>,
    sequence: u64,
    proof: Option<Proof>,
}

impl Control {
    pub fn accepted(&mut self, index: u64, ticket: u64, deposit: u128, protection: u64) {
        self.changes.push((index, ticket, deposit, protection));
        self.proof = None;
    }
}

fn reference(world: World, token: u64) -> ResidentRef {
    (world, u32::from(protocol::RESIDENT), 0, token)
}
fn resolve(world: World, subject: ResidentRef) -> Option<u64> {
    (subject.3 != 0 && subject == reference(world, subject.3)).then_some(subject.3)
}

impl Matrix {
    // Archive checks must reconcile both indices and the full chain of custody.
    pub(super) fn valid_identity(&self) -> bool {
        let p = &self.people;
        let count = p.records.len();
        if [p.tokens.len(), p.serials.len(), p.minted.len()]
            .iter()
            .any(|&n| n != count)
        {
            return false;
        }
        if p.control.len() != count as u64 {
            return false;
        }
        let mut total = 0u64;
        for (&id, (signer, record, revision)) in &p.records {
            let Some(control) = p.control.get(id) else {
                return false;
            };
            if id == 0
                || id > count as u64
                || id != record.0
                || *signer == ActorId::zero()
                || p.minted.get(signer) != Some(&id)
                || self
                    .catalog
                    .edition((catalog::PERSON, record.6), *revision)
                    .is_none()
            {
                return false;
            }
            let mut wallet = *signer;
            let mut last = 0;
            let mut previous_ticket = 0;
            for &(index, ticket, nonce, _) in &control.changes {
                let Some(&(token, from, to, _, _)) = p.handovers.history.get(index) else {
                    return false;
                };
                if index <= last
                    || index > p.handovers.history.len()
                    || ticket <= previous_ticket
                    || token != id
                    || from != wallet
                    || to == from
                    || to == ActorId::zero()
                    || nonce == 0
                    || !self
                        .receipts
                        .get(&(from, nonce))
                        .is_some_and(|r| r.0 == transfers::OFFER && r.1 == 2)
                {
                    return false;
                }
                wallet = to;
                last = index;
                previous_ticket = ticket;
                total += 1;
            }
            if p.holder(id) != wallet || p.token(wallet) != id {
                return false;
            }
        }
        total == p.handovers.history.len()
    }

    // Shared by preflight and both sides of the actual handover.
    pub(super) fn conflicts(&self, id: u64) -> u8 {
        let mut bits = if self.open_order(id) { 16 } else { 0 };
        if self.pending.contains_key(&id) || self.registrations.contains_key(&id) {
            bits |= EXPLORATION
        }
        if self.assets.busy.contains_key(&id) {
            bits |= ESTATE
        }
        if self.security.changes.contains_key(&id) {
            bits |= PROTECTION
        }
        bits
    }

    fn proof_open(&self, id: u64, now: u32) -> bool {
        self.lifecycle.phase(now) == 0
            && self.lifecycle.permits(transfers::OFFER, now)
            && self.people.handovers.active(id, now).is_none()
    }

    fn issue_proof(
        &mut self,
        id: u64,
        who: ActorId,
        expected: (u64, u64),
        proof: Proof,
        now: u32,
    ) -> bool {
        let p = &self.people;
        let (audience, challenge, end, _) = proof;
        if who == ActorId::zero()
            || p.holder(id) != who
            || p.token(who) != id
            || expected.0 != p.version(id)
            || audience == ActorId::zero()
            || audience == who
            || challenge == [0; 32]
            || end <= now
            || end - now > MAX_PROOF_BLOCKS
            || !self.proof_open(id, now)
        {
            return false;
        }
        let Some(c) = self.people.control.get_mut(id) else {
            return false;
        };
        if c.sequence != expected.1 || c.proof.is_some_and(|p| now < p.2) {
            return false;
        }
        let Some(next) = c.sequence.checked_add(1) else {
            return false;
        };
        c.sequence = next;
        c.proof = Some(proof);
        true
    }

    fn close_proof(
        &mut self,
        id: u64,
        caller: ActorId,
        version: u64,
        grant: MessageId,
        challenge: Option<[u8; 32]>,
        now: u32,
    ) -> bool {
        if self.lifecycle.archive.is_some()
            || caller == ActorId::zero()
            || version != self.people.version(id)
        {
            return false;
        }
        let Some((audience, digest, end, issued)) =
            self.people.control.get(id).and_then(|c| c.proof)
        else {
            return false;
        };
        if issued != grant {
            return false;
        }
        match challenge {
            Some(input)
                if caller == audience
                    && input == digest
                    && now < end
                    && self.proof_open(id, now) =>
            {
                ()
            }
            None if caller == self.people.holder(id) => (),
            _ => return false,
        }
        self.people.control.get_mut(id).unwrap().proof = None;
        true
    }
}

pub struct ResidentIdentity<'a>(pub(super) &'a Genesis);

impl ResidentIdentity<'_> {
    fn writable(&self, subject: ResidentRef, scope: (u32, u32)) -> Option<u64> {
        require_zero_value();
        if !self.0.binding.active(scope) {
            return None;
        }
        resolve(self.0.world, subject)
    }
}

#[service]
impl ResidentIdentity<'_> {
    #[export]
    pub fn identity_info(&self) -> (([u8; 32], ActorId), u16, u32, u32) {
        (
            self.0.world,
            1,
            u32::from(protocol::RESIDENT),
            MAX_PROOF_BLOCKS,
        )
    }

    #[export]
    pub fn resident_of(&self, wallet: ActorId) -> (Option<ResidentRef>, Option<ResidentRef>) {
        let s = self.0.state.borrow();
        let make = |id: &u64| reference(self.0.world, *id);
        (
            s.people.tokens.get(&wallet).map(make),
            s.people.minted.get(&wallet).map(make),
        )
    }

    #[export]
    pub fn birth_of(
        &self,
        subject: ResidentRef,
    ) -> Option<(
        ActorId,
        ActorId,
        ActorId,
        (u64, u64, u32, u64, MessageId, String, u32, u8),
        u32,
        [u8; 32],
    )> {
        let id = resolve(self.0.world, subject)?;
        let s = self.0.state.borrow();
        let (signer, record, revision) = s.people.records.get(&id)?;
        let (source, birth) = (self.0.world.1, self.0.birth);
        let (digest, ..) = s.catalog.edition((catalog::PERSON, record.6), *revision)?;
        Some((*signer, source, birth, record.clone(), *revision, digest))
    }

    #[export]
    pub fn control_of(&self, subject: ResidentRef) -> Option<(ActorId, u64, u64, u8, [u64; 2])> {
        let id = resolve(self.0.world, subject)?;
        let s = self.0.state.borrow();
        let owner = *s.people.serials.get(&id)?;
        let mut mask = s.conflicts(id);
        if s.people
            .handovers
            .active(id, exec::block_height())
            .is_some()
        {
            mask |= HANDOVER
        }
        Some((
            owner,
            s.people.version(id),
            s.security.revision(id),
            mask,
            s.inventory.get(&id).copied().unwrap_or_default(),
        ))
    }

    #[export]
    pub fn change_at(
        &self,
        subject: ResidentRef,
        version: u64,
    ) -> Option<(u64, u64, u128, u64, ActorId, ActorId, u32, MessageId)> {
        let id = resolve(self.0.world, subject)?;
        let s = self.0.state.borrow();
        let i = usize::try_from(version.checked_sub(2)?).ok()?;
        let &(index, ticket, nonce, guard) = s.people.control.get(id)?.changes.get(i)?;
        let &(token, from, to, height, message) = s.people.handovers.history.get(index)?;
        (token == id).then_some((index, ticket, nonce, guard, from, to, height, message))
    }

    #[export]
    pub fn proof_of(&self, subject: ResidentRef) -> Option<(u64, u64, Option<Proof>)> {
        let id = resolve(self.0.world, subject)?;
        let s = self.0.state.borrow();
        let c = s.people.control.get(id)?;
        Some((
            s.people.version(id),
            c.sequence,
            c.proof.filter(|p| exec::block_height() < p.2),
        ))
    }

    #[export]
    pub fn approve_proof(
        &mut self,
        subject: ResidentRef,
        expected: (u64, u64),
        audience: ActorId,
        challenge: [u8; 32],
        valid_before: u32,
        scope: (u32, u32),
    ) -> bool {
        let Some(id) = self.writable(subject, scope) else {
            return false;
        };
        self.0.state.borrow_mut().issue_proof(
            id,
            msg::source(),
            expected,
            (audience, challenge, valid_before, msg::id()),
            exec::block_height(),
        )
    }
    #[export]
    pub fn consume_proof(
        &mut self,
        subject: ResidentRef,
        version: u64,
        grant: MessageId,
        challenge: [u8; 32],
        scope: (u32, u32),
    ) -> bool {
        let Some(id) = self.writable(subject, scope) else {
            return false;
        };
        self.0.state.borrow_mut().close_proof(
            id,
            msg::source(),
            version,
            grant,
            Some(challenge),
            exec::block_height(),
        )
    }
    #[export]
    pub fn revoke_proof(
        &mut self,
        subject: ResidentRef,
        version: u64,
        grant: MessageId,
        scope: (u32, u32),
    ) -> bool {
        let Some(id) = self.writable(subject, scope) else {
            return false;
        };
        self.0.state.borrow_mut().close_proof(
            id,
            msg::source(),
            version,
            grant,
            None,
            exec::block_height(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use transfers::{ACCEPT, CANCEL, OFFER, Result};
    const A: ActorId = ActorId::new([1; 32]);
    const B: ActorId = ActorId::new([2; 32]);
    const C: ActorId = ActorId::new([3; 32]);
    const WORLD: World = ([4; 32], C);
    const MSG: MessageId = MessageId::new([5; 32]);
    const PROOF: Proof = (C, [9; 32], 120, MSG);

    fn base() -> Matrix {
        let mut s = Matrix::create([2; 32]);
        let site = *s
            .plots
            .iter()
            .find(|(_, p)| is_plain(p.elevation))
            .unwrap()
            .0;
        assert!(s.enroll(A, 1, (0, site, 1, 0, MSG, "A".into(), 19, 1)));
        s
    }

    #[test]
    fn cross_world_or_out_of_scope_references_never_resolve() {
        assert_eq!(resolve(WORLD, reference(WORLD, 1)), Some(1));
        for subject in [
            reference(([5; 32], C), 1),
            reference(([4; 32], B), 1),
            reference(WORLD, 0),
            (WORLD, 257, 0, 1),
            (WORLD, 1, 1, 1),
        ] {
            assert_eq!(resolve(WORLD, subject), None);
        }
        assert_eq!(reference(WORLD, 1).encode().len(), 84);
    }

    #[test]
    fn dense_indices_handle_page_boundaries_and_never_alias_large_keys() {
        let mut log = Log::default();
        for i in 1..=193 {
            assert_eq!(log.push(i), i);
        }
        for i in 1..=193 {
            assert_eq!(log.get(i), Some(&i));
        }
        for i in [0, 194, 1 + (1u64 << 32), 1 + (1u64 << 38), u64::MAX] {
            assert!(log.get(i).is_none());
            assert!(log.get_mut(i).is_none());
        }
    }

    #[test]
    fn proof_is_bound_to_audience_challenge_grant_and_exclusive_expiry() {
        let mut s = base();
        for bad in [
            (A, [9; 32], 120, MSG),
            (ActorId::zero(), [9; 32], 120, MSG),
            (C, [0; 32], 120, MSG),
            (C, [9; 32], 1, MSG),
            (C, [9; 32], 122, MSG),
        ] {
            assert!(!s.issue_proof(1, A, (1, 0), bad, 1));
        }
        assert!(!s.issue_proof(1, B, (1, 0), PROOF, 1));
        assert!(s.issue_proof(1, A, (1, 0), PROOF, 1));
        assert!(!s.issue_proof(1, A, (1, 1), PROOF, 2));
        assert!(!s.close_proof(1, B, 1, MSG, Some([9; 32]), 2));
        assert!(!s.close_proof(1, C, 1, MSG, None, 2));
        assert!(!s.close_proof(1, C, 1, MSG, Some([8; 32]), 2));
        assert!(!s.close_proof(1, C, 1, MessageId::zero(), Some([9; 32]), 2));
        assert!(!s.close_proof(1, C, 1, MSG, Some([9; 32]), 120));
        let next = (C, [9; 32], 150, MessageId::new([6; 32]));
        assert!(!s.issue_proof(1, A, (1, 0), next, 120));
        assert!(s.issue_proof(1, A, (1, 1), next, 120));
        assert!(!s.close_proof(1, A, 1, MSG, None, 121));
        assert!(s.close_proof(1, C, 1, next.3, Some([9; 32]), 121));
        assert!(!s.close_proof(1, C, 1, next.3, Some([9; 32]), 121));
        s.people.control.get_mut(1).unwrap().sequence = u64::MAX;
        assert!(!s.issue_proof(1, A, (1, u64::MAX), next, 122));
    }

    #[test]
    fn conflict_recheck_blocks_acceptance_but_preserves_exits() {
        let mut s = base();
        assert!(s.issue_proof(1, A, (1, 0), PROOF, 1));
        assert_eq!(
            s.handover_request((A, 2), OFFER, 1, B, 0, 2, MSG, IDENTITY_FEE),
            Result::Held(1)
        );
        assert!(!s.close_proof(1, C, 1, MSG, Some([9; 32]), 3));
        s.registrations.insert(1, 5);
        s.assets.busy.insert(1, 1);
        s.security.changes.insert(1, (C, 1, 1, 99));
        assert_eq!(s.conflicts(1), 7);
        assert!(!s.authorized(B, (1, 1), (1, 1), ACCEPT, 3));
        assert_eq!(
            s.handover_request((B, 3), ACCEPT, 1, B, 1, 3, MSG, 0),
            Result::Rejected
        );
        assert_eq!(
            s.handover_request((A, 4), CANCEL, 1, B, 1, 3, MSG, 0),
            Result::Refund(A)
        );
        assert!(!s.authorized(A, (1, 1), (1, 1), OFFER, 3));
        assert_eq!(s.people.version(1), 1);
        s.lifecycle.pauses.insert(5, (3, 10, "pause".into()));
        assert!(!s.close_proof(1, C, 1, MSG, Some([9; 32]), 4));
        assert!(s.close_proof(1, A, 1, MSG, None, 4));
        assert!(!s.issue_proof(1, A, (1, 1), PROOF, 5));
    }

    #[test]
    fn custody_reconciles_after_return_and_rejects_corrupted_history() {
        let mut s = base();
        assert!(s.issue_proof(1, A, (1, 0), PROOF, 1));
        for (from, to, ticket) in [(A, B, 1), (B, A, 2)] {
            let nonce = 10 * u128::from(ticket);
            assert_eq!(
                s.handover_request((from, nonce), OFFER, 1, to, 0, 3, MSG, IDENTITY_FEE),
                Result::Held(ticket)
            );
            assert_eq!(
                s.handover_request((to, nonce + 1), ACCEPT, 1, to, ticket, 4, MSG, 0),
                Result::Paid
            );
            assert!(s.checkpoint(WORLD).is_some());
        }
        assert_eq!(s.people.holder(1), A);
        assert_eq!(s.people.version(1), 3);
        assert!(!s.close_proof(1, C, 3, MSG, Some([9; 32]), 5));
        assert!(!s.issue_proof(1, A, (1, 1), PROOF, 6));
        assert_eq!(s.people.minted.get(&A), Some(&1));
        assert!(!s.people.minted.contains_key(&B));
        let record = s.people.records[&1].1.clone();
        assert!(!s.enroll(A, 50, record.clone()));
        assert!(s.enroll(B, 51, record));
        assert!(s.checkpoint(WORLD).is_some());
        s.people.handovers.history.get_mut(2).unwrap().1 = C;
        assert!(s.checkpoint(WORLD).is_none());
        s.people.handovers.history.get_mut(2).unwrap().1 = B;
        s.receipts.remove(&(A, 10));
        assert!(s.checkpoint(WORLD).is_none());
    }

    #[test]
    fn scale_identity_fixtures_preserve_full_width_ids() {
        let subject = reference(WORLD, u64::MAX);
        let request = (subject, u64::MAX, MSG, [9u8; 32], (0u32, 1u32));
        let fixtures = include_str!("../../../../../docs/development/vara-v15-abi.md")
            .lines()
            .filter_map(|s| s.strip_prefix("0x"))
            .collect::<Vec<_>>();
        assert_eq!(fixtures.len(), 2);
        assert_eq!(sails_rs::hex::encode(subject.encode()), fixtures[0]);
        assert_eq!(sails_rs::hex::encode(request.encode()), fixtures[1]);
    }
}
