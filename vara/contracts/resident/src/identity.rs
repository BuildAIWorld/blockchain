// World-scoped identity. A proof confirms control to one audience, never an
// authorization to spend, issue an asset, vote or sign for another account.
use crate::*;
type World = ([u8; 32], ActorId);
pub type ResidentRef = (World, u32, u64, u64);
pub type Proof = (ActorId, [u8; 32], u32, MessageId); // audience, challenge, exclusive expiry, grant
pub const MAX_PROOF_BLOCKS: u32 = 120;
pub const EXPLORATION: u8 = 1;
pub const ESTATE: u8 = 2;
pub const PROTECTION: u8 = 4;
pub const HANDOVER: u8 = 8;

#[derive(Default, Encode)]
#[codec(crate = scale_codec)]
pub struct Control {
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
    (world, u32::from(1u8), 0, token)
}
fn resolve(world: World, subject: ResidentRef) -> Option<u64> {
    (subject.3 != 0 && subject == reference(world, subject.3)).then_some(subject.3)
}

impl State {
    pub(crate) fn conflicts(&self, id: u64) -> u8 {
        let locked = self.busy.conflicts(id);
        locked
            | if self.security.changes.contains_key(&id) {
                PROTECTION
            } else {
                0
            }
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

pub struct ResidentIdentity<'a>(pub(crate) &'a Resident);

impl ResidentIdentity<'_> {
    fn writable(&self, subject: ResidentRef, scope: (u32, u32)) -> Option<u64> {
        require_zero_value();
        if !self.0.binding.active() || scope != (0, 1) {
            return None;
        }
        resolve(self.0.binding.manifest.identity(), subject)
    }
}

#[service]
impl ResidentIdentity<'_> {
    #[export]
    pub fn identity_info(&self) -> (([u8; 32], ActorId), u16, u32, u32) {
        (
            self.0.binding.manifest.identity(),
            1,
            u32::from(1u8),
            MAX_PROOF_BLOCKS,
        )
    }

    #[export]
    pub fn resident_of(&self, wallet: ActorId) -> (Option<ResidentRef>, Option<ResidentRef>) {
        let s = self.0.state.borrow();
        let make = |id: &u64| reference(self.0.binding.manifest.identity(), *id);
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
        (u64, Point, u32, u64, MessageId, String, u32, u8),
        u32,
        [u8; 32],
    )> {
        let id = resolve(self.0.binding.manifest.identity(), subject)?;
        let s = self.0.state.borrow();
        let (signer, record, revision) = s.people.records.get(&id)?;
        let (source, birth) = (self.0.binding.manifest.identity().1, exec::program_id());
        let digest = *s.people.digests.get(&id)?;
        Some((
            *signer,
            source,
            birth,
            profile::view(record),
            *revision,
            digest,
        ))
    }

    #[export]
    pub fn control_of(&self, subject: ResidentRef) -> Option<(ActorId, u64, u64, u8)> {
        let id = resolve(self.0.binding.manifest.identity(), subject)?;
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
        Some((owner, s.people.version(id), s.security.revision(id), mask))
    }

    #[export]
    pub fn change_at(
        &self,
        subject: ResidentRef,
        version: u64,
    ) -> Option<(u64, u64, u128, u64, ActorId, ActorId, u32, MessageId)> {
        let id = resolve(self.0.binding.manifest.identity(), subject)?;
        let s = self.0.state.borrow();
        let i = usize::try_from(version.checked_sub(2)?).ok()?;
        let &(index, ticket, nonce, guard) = s.people.control.get(id)?.changes.get(i)?;
        let &(token, from, to, height, message) = s.people.handovers.history.get(index)?;
        (token == id).then_some((index, ticket, nonce, guard, from, to, height, message))
    }

    #[export]
    pub fn proof_of(&self, subject: ResidentRef) -> Option<(u64, u64, Option<Proof>)> {
        let id = resolve(self.0.binding.manifest.identity(), subject)?;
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
    const A: ActorId = ActorId::new([1; 32]);
    const B: ActorId = ActorId::new([2; 32]);
    const C: ActorId = ActorId::new([3; 32]);
    const WORLD: World = ([4; 32], C);
    const MSG: MessageId = MessageId::new([5; 32]);
    const PROOF: Proof = (C, [9; 32], 120, MSG);
    fn base() -> State {
        let mut s = State::default();
        s.people.control.push(Default::default());
        s.people.serials.insert(1, A);
        s.people.tokens.insert(A, 1);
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
    fn return_to_original_wallet_does_not_restore_old_grants() {
        use transfers::{ACCEPT, OFFER, Result};
        let mut s = base();
        assert!(s.issue_proof(1, A, (1, 0), PROOF, 1));
        let fee = s.rules.at(1).transfer;
        for (i, (from, to)) in [(A, B), (B, A)].into_iter().enumerate() {
            let seq = i as u64 + 1;
            assert_eq!(
                s.handover_request((from, seq as u128), OFFER, 1, to, 0, 3, MSG, fee),
                Result::Held(seq)
            );
            assert!(s.authorized(to, (1, 1), (seq, 1), ACCEPT, 4));
            assert_eq!(
                s.handover_request((to, (seq + 10) as u128), ACCEPT, 1, to, seq, 4, MSG, 0),
                Result::Paid
            );
        }
        assert_eq!(s.people.version(1), 3);
        assert!(!s.authorized(A, (1, 1), (1, 1), 23, 5));
        assert!(s.authorized(A, (1, 1), (3, 1), 23, 5));
        assert!(!s.close_proof(1, C, 3, MSG, Some([9; 32]), 5));
    }
}
