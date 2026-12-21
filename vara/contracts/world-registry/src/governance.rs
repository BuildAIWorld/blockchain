// Opt-in, bounded DEV charter. No generic dispatch, player funds or asset writes.
use super::*;
use admission::Proposal;
pub(super) type Charter = (ActorId, [ActorId; 2], Hash, Hash);
type Hasher = Blake2b<U32>;
const NOTICE: u32 = 6;
const WINDOW: u32 = 100;
const DELIVERY: u32 = 16;
const TERM: u32 = 60;
const GRANT: u8 = 1;
const REVOKE: u8 = 2;
const REPLACE: u8 = 3;
const TECH: u8 = 1;
const WORLD: u8 = 2;
const CONTROLLER: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0x96, 0xe7, 0x21, 0x56, 0xd3, 0xaf, 0x4b, 0x8d, 0x0a, 0x00, 0x00, 0x00,
];
const POSITION: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xc5, 0xa4, 0xa8, 0x86, 0xeb, 0xb1, 0xc1, 0x72, 0x01, 0x00, 0x00, 0x00,
];
const PLAN: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xe1, 0xb5, 0x64, 0x28, 0x67, 0x6d, 0x4d, 0x25, 0x03, 0x00, 0x00, 0x00,
];
const ACTIVATE: [u8; 16] = [
    0x47, 0x4d, 0x01, 0x10, 0xe1, 0xb5, 0x64, 0x28, 0x67, 0x6d, 0x4d, 0x25, 0x00, 0x00, 0x00, 0x00,
];

async fn lookup<T: Decode>(target: ActorId, mut header: Header, arg: impl Encode) -> Option<T> {
    let mut bytes = header.to_vec();
    arg.encode_to(&mut bytes);
    let reply = msg::send_bytes_for_reply(target, bytes, 0, 0)
        .ok()?
        .await
        .ok()?;
    header[14] = 1;
    let mut data = reply.strip_prefix(&header)?;
    let value = Option::<T>::decode(&mut data).ok()?;
    if data.is_empty() { value } else { None }
}
fn dispatch(to: ActorId, header: Header, arg: impl Encode) -> bool {
    let mut data = header.to_vec();
    arg.encode_to(&mut data);
    msg::send_bytes_with_gas(to, data, 10_000_000_000, 0).is_ok()
}

#[derive(Default, Clone)]
struct Ballot {
    // Immutable accepted signatures. One wallet and one permanent resident per ballot.
    votes: Vec<(u64, ActorId, u64, u32)>,
}
impl Ballot {
    fn cast(&mut self, voter: (u64, ActorId, u64, u32)) -> bool {
        if self.votes.len() >= 2 || self.votes.iter().any(|v| v.0 == voter.0 || v.1 == voter.1) {
            return false;
        }
        self.votes.push(voter);
        true
    }
}

#[derive(Clone)]
struct Motion {
    action: u8,
    manifest: Hash,
    tech_epoch: u32,
    leader_epoch: u32,
    stage: u8,
    until: u32,
    ready: u32,
    technical: Option<ActorId>,
    world: Vec<ActorId>,
    residents: Ballot,
    done: u32,
}
impl Motion {
    fn live(&self, g: &Polity, now: u32) -> bool {
        self.done == 0
            // A batch of pre-signed renewals cannot roll the delivery fence
            // forward indefinitely. A fresh vote and notice must fit between.
            && (self.action!=GRANT || self.until.saturating_sub(WINDOW)>=g.delivery)
            && self.stage == g.stage
            && self.leader_epoch == g.leader_epoch
            && now < self.until
            && (self.action == REVOKE || self.tech_epoch == g.epoch)
    }
    fn quorum(&self) -> bool {
        (self.action == REVOKE || self.technical.is_some())
            && match self.stage {
                1 => self.world.len() == 1,
                2 => self.world.len() == 2,
                3 => self.residents.votes.len() == 2,
                _ => false,
            }
    }
    fn notice(&mut self, now: u32) {
        if self.ready == 0 && self.quorum() {
            self.ready = now.saturating_add(NOTICE);
        }
    }
    fn sign(&mut self, g: &Polity, who: ActorId, mask: u8, now: u32) -> bool {
        if !self.live(g, now) || !(1..=3).contains(&mask) {
            return false;
        }
        if mask == 3
            && !(self.stage == 1 && g.epoch == 1 && g.leader_epoch == 1 && who == g.founder)
        {
            return false;
        }
        if mask & TECH != 0
            && (self.action == REVOKE
                || who != g.tech
                || self.technical.is_some()
                || self.residents.votes.iter().any(|v| v.1 == who))
        {
            return false;
        }
        if mask & WORLD != 0
            && (self.world.contains(&who)
                || match self.stage {
                    1 => who != g.leader,
                    2 => !g.committee.contains(&who),
                    _ => true,
                })
        {
            return false;
        }
        if mask & TECH != 0 {
            self.technical = Some(who)
        }
        if mask & WORLD != 0 {
            self.world.push(who)
        }
        self.notice(now);
        true
    }
}

pub(super) struct Polity {
    founder: ActorId,
    committee: [ActorId; 2],
    bond: ActorId,
    tech: ActorId,
    leader: ActorId,
    leader_epoch: u32,
    pending: [Option<u64>; 2],
    changes: collections::BTreeMap<u64, Change>,
    epoch: u32,
    stage: u8,
    candidate: Proposal,
    pub(super) manifest: Hash,
    pub(super) delivery: u32,
    archive: collections::BTreeMap<u64, (Hash, Vec<u8>)>,
    motions: collections::BTreeMap<Hash, Motion>,
    enrollment: collections::BTreeMap<u64, (ActorId, u64, u32, u32)>,
    ballots: collections::BTreeMap<(u8, u32), Ballot>,
    // (motion, successor, stop, exclusive deadline)
    transition: Option<(Hash, ActorId, u32, u32)>,
    sealed: Option<(Hash, ActorId, Hash, u32)>,
}
impl Polity {
    pub(super) fn new(
        (founder, committee, code, bond_code): Charter,
        codes: [Hash; 3],
        members: [ActorId; 2],
        project: ActorId,
        salt: Hash,
    ) -> Self {
        let bond = address(bond_code, salt);
        assert!(code != bond_code && !codes.contains(&bond_code) && bond_code != [0; 32]);
        let candidate =
            admission::initial(members[0], &codes, &[(code, [1; 32], [2, 0], 2)]).unwrap()[0];
        let accounts = [
            founder,
            committee[0],
            committee[1],
            project,
            members[0],
            members[1],
            bond,
            candidate.2,
        ];
        for (i, a) in accounts.iter().enumerate() {
            if (i == 1 || i == 2) && committee == [ActorId::zero(); 2] {
                continue;
            }
            assert!(*a != ActorId::zero() && !accounts[..i].contains(a))
        }
        Self {
            founder,
            committee,
            bond,
            tech: founder,
            leader: founder,
            leader_epoch: 1,
            pending: [None; 2],
            changes: Default::default(),
            epoch: 1,
            stage: 1,
            candidate,
            manifest: [0; 32],
            archive: Default::default(),
            delivery: 0,
            motions: Default::default(),
            enrollment: Default::default(),
            ballots: Default::default(),
            transition: None,
            sealed: None,
        }
    }
    fn cast(
        &mut self,
        stage: u8,
        round: u32,
        hash: Hash,
        token: u64,
        actor: ActorId,
        version: u64,
        now: u32,
    ) -> bool {
        let Some(&(wallet, epoch, start, until)) = self.enrollment.get(&token) else {
            return false;
        };
        if (wallet, epoch) != (actor, version)
            || now < start.saturating_add(NOTICE)
            || now >= until
            || stage != self.stage
        {
            return false;
        }
        let voter = (token, wallet, epoch, now);
        if hash == [0; 32] {
            if self.committee.contains(&ActorId::zero())
                || stage >= 3
                || round != now / TERM
                || now < self.delivery
                || until / TERM <= round
            {
                return false;
            }
            let b = self.ballots.entry((stage, round)).or_default();
            if !b.cast(voter) {
                return false;
            }
            if b.votes.len() == 2 {
                self.stage += 1;
            }
            true
        } else {
            let Some(mut m) = self.motions.get(&hash).cloned() else {
                return false;
            };
            if stage != 3
                || round != 0
                || !m.live(self, now)
                || until < m.until
                || (m.action != REVOKE && actor == self.tech)
                || !m.residents.cast(voter)
            {
                return false;
            }
            m.notice(now);
            self.motions.insert(hash, m);
            true
        }
    }
    fn open(
        &mut self,
        world: (Hash, ActorId, ActorId),
        action: u8,
        manifest: Hash,
        now: u32,
        revoked: bool,
    ) -> Option<Hash> {
        let until = now.checked_add(WINDOW)?;
        if manifest == [0; 32]
            || !(match action {
                GRANT => {
                    !revoked
                        && now >= self.delivery
                        && (self.manifest == [0; 32] || self.manifest == manifest)
                }
                REVOKE => !revoked && self.manifest == manifest,
                REPLACE => {
                    self.stage == 3 && revoked && self.manifest == manifest && self.sealed.is_none()
                }
                _ => false,
            })
        {
            return None;
        }
        let seq = self.motions.len() as u64 + 1;
        let body = (
            b"MAW/Gov/v2",
            world,
            seq,
            action,
            manifest,
            self.candidate,
            (1u32, 1u32),
            (self.leader, self.leader_epoch),
            self.tech,
            self.epoch,
            self.stage,
            now,
            until,
            NOTICE,
            DELIVERY,
        )
            .encode();
        let digest: Hash = Hasher::digest(&body).into();
        self.motions.insert(
            digest,
            Motion {
                action,
                manifest,
                tech_epoch: self.epoch,
                leader_epoch: self.leader_epoch,
                stage: self.stage,
                until,
                ready: 0,
                technical: None,
                world: vec![],
                residents: Default::default(),
                done: 0,
            },
        );
        self.archive.insert(seq, (digest, body));
        Some(digest)
    }
}

pub struct Governance<'a>(pub(super) &'a WorldRegistry);
fn clean() -> u32 {
    assert_eq!(msg::value(), 0);
    exec::block_height()
}
#[service]
impl Governance<'_> {
    #[export]
    pub fn mandate(
        &self,
    ) -> Option<(
        ActorId,
        [ActorId; 2],
        ActorId,
        ActorId,
        u32,
        u8,
        u32,
        [u8; 32],
        u32,
    )> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        Some((
            g.founder,
            g.committee,
            g.bond,
            g.tech,
            g.epoch,
            g.stage,
            g.delivery,
            g.manifest,
            exec::block_height() / TERM,
        ))
    }
    #[export]
    pub fn transfer_review(&mut self, next: ActorId, epoch: u32) -> bool {
        let now = clean();
        if self.0.members.contains(&next) || next == self.0.project || next == exec::program_id() {
            return false;
        }
        self.0.polity.borrow_mut().as_mut().is_some_and(|g| {
            g.schedule(msg::source(), TECH, next, epoch, false, now)
                .is_some()
        })
    }
    #[export]
    pub async fn enroll_voter(&mut self, token: u64, version: u64) -> bool {
        clean();
        let Some(bond) = self.0.polity.borrow().as_ref().map(|g| g.bond) else {
            return false;
        };
        let who = msg::source();
        let Some((_, end)) = lookup::<(u32, u32)>(bond, POSITION, who).await else {
            return false;
        };
        if lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, token).await
            != Some((who, version))
        {
            return false;
        }
        let now = exec::block_height();
        if now >= end {
            return false;
        }
        let mut state = self.0.polity.borrow_mut();
        let g = state.as_mut().unwrap();
        if let Some(&(wallet, v, _, expiry)) = g.enrollment.get(&token) {
            if v > version || ((wallet, v) == (who, version) && expiry >= end) {
                return false;
            }
        }
        g.enrollment.insert(token, (who, version, now, end));
        true
    }
    #[export]
    pub fn voter(&self, token: u64) -> Option<(ActorId, u64, u32, u32)> {
        self.0
            .polity
            .borrow()
            .as_ref()?
            .enrollment
            .get(&token)
            .copied()
    }
    #[export]
    pub async fn vote(
        &mut self,
        stage: u8,
        round: u32,
        digest: [u8; 32],
        token: u64,
        version: u64,
    ) -> bool {
        clean();
        let who = msg::source();
        if self.0.polity.borrow().is_none() || self.0.proofs.borrow().since == 0 {
            return false;
        }
        if lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, token).await
            != Some((who, version))
        {
            return false;
        }
        self.0.polity.borrow_mut().as_mut().is_some_and(|g| {
            g.cast(
                stage,
                round,
                digest,
                token,
                who,
                version,
                exec::block_height(),
            )
        })
    }
    #[export]
    pub fn ballots(&self, stage: u8, round: u32) -> Vec<(u64, ActorId, u64, u32)> {
        self.0
            .polity
            .borrow()
            .as_ref()
            .and_then(|g| g.ballots.get(&(stage, round)))
            .map(|b| b.votes.clone())
            .unwrap_or_default()
    }
    #[export]
    pub async fn propose(
        &mut self,
        action: u8,
        manifest: [u8; 32],
        resident: u64,
    ) -> Option<[u8; 32]> {
        clean();
        if self.0.proofs.borrow().since == 0 {
            return None;
        }
        let who = msg::source();
        let voter = if resident == 0 {
            None
        } else {
            lookup::<(ActorId, u64)>(self.0.members[0], CONTROLLER, resident).await
        };
        let now = exec::block_height();
        let mut state = self.0.polity.borrow_mut();
        let g = state.as_mut()?;
        if !(who == g.tech
            || (g.stage == 1 && who == g.leader)
            || (g.stage == 2 && g.committee.contains(&who))
            || (g.stage == 3
                && g.enrollment.get(&resident).is_some_and(|v| {
                    v.0 == who
                        && voter == Some((who, v.1))
                        && now >= v.2.saturating_add(NOTICE)
                        && v.3 > now
                })))
        {
            return None;
        }
        let revoked = self.0.proposals.borrow().first().is_some_and(|p| p.7);
        g.open(
            (self.0.network, self.0.members[0], exec::program_id()),
            action,
            manifest,
            now,
            revoked,
        )
    }
    #[export]
    pub fn motion(
        &self,
        digest: [u8; 32],
    ) -> Option<(
        u8,
        [u8; 32],
        u32,
        u8,
        u32,
        u32,
        Option<ActorId>,
        Vec<ActorId>,
        Vec<(u64, ActorId, u64, u32)>,
        u32,
    )> {
        let state = self.0.polity.borrow();
        let m = state.as_ref()?.motions.get(&digest)?;
        Some((
            m.action,
            m.manifest,
            m.tech_epoch,
            m.stage,
            m.until,
            m.ready,
            m.technical,
            m.world.clone(),
            m.residents.votes.clone(),
            m.done,
        ))
    }
    #[export]
    pub fn approve(&mut self, digest: [u8; 32], mask: u8) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some(mut m) = g.motions.get(&digest).cloned() else {
            return false;
        };
        if !m.sign(g, msg::source(), mask, now) {
            return false;
        }
        g.motions.insert(digest, m);
        true
    }
    #[export]
    pub fn latest(&self) -> Option<(u64, [u8; 32])> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        Some(
            g.archive
                .last_key_value()
                .map_or((0, [0; 32]), |(&seq, (id, _))| (seq, *id)),
        )
    }
    #[export]
    pub fn execute(&mut self, digest: [u8; 32]) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some(m) = g.motions.get(&digest) else {
            return false;
        };
        if !m.live(g, now) || !m.quorum() || m.ready == 0 || now < m.ready {
            return false;
        }
        let mut list = self.0.proposals.borrow_mut();
        match m.action {
            GRANT => {
                if now < g.delivery
                    || list.first().is_some_and(|p| p.7)
                    || (g.manifest != [0; 32] && g.manifest != m.manifest)
                {
                    return false;
                }
                if list.is_empty() {
                    list.push(g.candidate);
                }
                g.manifest = m.manifest;
                g.delivery = now.saturating_add(DELIVERY).min(m.until);
            }
            REVOKE => {
                let Some(p) = list.first_mut() else {
                    return false;
                };
                if p.7 || g.manifest != m.manifest {
                    return false;
                }
                p.7 = true;
                g.delivery = 0;
            }
            REPLACE => {
                if g.stage != 3
                    || !list.first().is_some_and(|p| p.6 && p.7)
                    || g.sealed.is_some()
                    || g.transition.is_some()
                {
                    return false;
                }
                let Some(end) = now.checked_add(40) else {
                    return false;
                };
                let next = successor(g.candidate, digest);
                g.transition = Some((digest, next, now + NOTICE, end));
            }
            _ => return false,
        }
        let action = m.action;
        g.motions.get_mut(&digest).unwrap().done = now;
        let p = list[0];
        drop(list);
        drop(state);
        if action == REPLACE {
            self.relay_plan();
        } else if p.6 || p.7 {
            Admission(self.0).send(1, p);
        }
        true
    }
    #[export]
    pub fn transition(&self) -> Option<([u8; 32], ActorId, u32, u32)> {
        self.0.polity.borrow().as_ref()?.transition
    }
    #[export]
    pub fn relay_plan(&mut self) -> bool {
        clean();
        let state = self.0.polity.borrow();
        let Some(g) = state.as_ref() else {
            return false;
        };
        let Some(plan) = g.transition else {
            return false;
        };
        g.sealed.is_none() && dispatch(g.candidate.2, PLAN, plan)
    }
    #[export]
    pub fn record_abort(&mut self, digest: [u8; 32]) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        if msg::source() != g.candidate.2
            || g.sealed.is_some()
            || !g.transition.is_some_and(|t| t.0 == digest && now >= t.3)
        {
            return false;
        }
        g.transition = None;
        true
    }
    #[export]
    pub fn record_seal(
        &mut self,
        digest: [u8; 32],
        target: ActorId,
        checkpoint: [u8; 32],
        at: u32,
    ) -> bool {
        let now = clean();
        let mut state = self.0.polity.borrow_mut();
        let Some(g) = state.as_mut() else {
            return false;
        };
        let Some((id, next, stop, end)) = g.transition else {
            return false;
        };
        let record = (digest, target, checkpoint, at);
        if msg::source() != g.candidate.2
            || (digest, target) != (id, next)
            || !(stop..end).contains(&at)
            || at > now
            || checkpoint == [0; 32]
            || g.sealed.is_some_and(|s| s != record)
        {
            return false;
        }
        g.sealed = Some(record);
        dispatch(next, ACTIVATE, (id, g.candidate.2, checkpoint, at))
    }
    #[export]
    pub fn writer(&self) -> Option<(ActorId, u32, Option<([u8; 32], ActorId, [u8; 32], u32)>)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        if g.manifest == [0; 32] {
            return None;
        }
        Some((
            g.sealed.map_or(g.candidate.2, |s| s.1),
            if g.sealed.is_some() { 2 } else { 1 },
            g.sealed,
        ))
    }
}
fn successor(p: Proposal, digest: Hash) -> ActorId {
    address(
        p.0,
        Hasher::digest((b"MAW/Production/v1", p.2, digest).encode()).into(),
    )
}

// Keep a stable path to the precise bytes voters signed after either
// authority rotates. No unbounded enumerations of proposals or voters.
pub struct Review<'a>(pub(super) &'a WorldRegistry);
#[service]
impl Review<'_> {
    #[export]
    pub fn preimage(&self, seq: u64) -> Option<([u8; 32], Vec<u8>)> {
        self.0.polity.borrow().as_ref()?.archive.get(&seq).cloned()
    }
    #[export]
    pub fn nomination(&self) -> Option<(ActorId, u32)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let c = g.changes.get(&g.pending(TECH, exec::block_height())?)?;
        Some((c.next, c.until))
    }
}

// Append-only decisions. The position's epoch and the unique decision number
// are independent: cancelling a decision must not recycle its identifier.
#[derive(Clone, Copy)]
struct Change {
    role: u8,
    from: ActorId,
    next: ActorId,
    epoch: u32,
    resign: bool,
    ready: u32,
    until: u32,
    result: u8,
    at: u32,
}

impl Polity {
    fn office(&self, role: u8) -> Option<(ActorId, u32)> {
        match role {
            TECH => Some((self.tech, self.epoch)),
            WORLD if self.stage == 1 => Some((self.leader, self.leader_epoch)),
            _ => None,
        }
    }
    fn eligible(&self, next: ActorId) -> bool {
        next != ActorId::zero()
            && !self.committee.contains(&next)
            && ![
                self.founder,
                self.leader,
                self.tech,
                self.bond,
                self.candidate.2,
            ]
            .contains(&next)
    }
    fn status(&self, change: &Change, now: u32) -> u8 {
        if change.result != 0 {
            return change.result;
        }
        if now >= change.until
            || self.office(change.role) != Some((change.from, change.epoch))
            || !self.eligible(change.next)
        {
            return 3;
        }
        0
    }
    fn pending(&self, role: u8, now: u32) -> Option<u64> {
        self.office(role)?;
        let id = self.pending[usize::from(role - 1)]?;
        (self.status(self.changes.get(&id)?, now) == 0).then_some(id)
    }
    fn schedule(
        &mut self,
        who: ActorId,
        role: u8,
        next: ActorId,
        epoch: u32,
        resign: bool,
        now: u32,
    ) -> Option<u64> {
        if self.office(role) != Some((who, epoch))
            || !self.eligible(next)
            || self.pending(role, now).is_some()
        {
            return None;
        }
        let id = (self.changes.len() as u64).checked_add(1)?;
        let change = Change {
            role,
            from: who,
            next,
            epoch,
            resign,
            ready: now.checked_add(NOTICE)?,
            until: now.checked_add(WINDOW)?,
            result: 0,
            at: 0,
        };
        self.changes.insert(id, change);
        self.pending[usize::from(role - 1)] = Some(id);
        Some(id)
    }
    fn finish(&mut self, who: ActorId, role: u8, id: u64, cancel: bool, now: u32) -> bool {
        if self.pending(role, now) != Some(id) {
            return false;
        }
        let mut item = self.changes[&id];
        if cancel {
            if who != item.from {
                return false;
            }
            item.result = 2;
        } else {
            if now < item.ready || now < self.delivery {
                return false;
            }
            let Some(epoch) = item.epoch.checked_add(1) else {
                return false;
            };
            if role == TECH {
                self.tech = item.next;
                self.epoch = epoch;
            } else {
                self.leader = item.next;
                self.leader_epoch = epoch;
            }
            item.result = 1;
            // A concurrent nomination for this address must never revive
            // even if the successful appointee moves away again.
            let other = usize::from(2 - role);
            if let Some(other_id) = self.pending[other] {
                let rival = self.changes.get_mut(&other_id).unwrap();
                if rival.next == item.next && now < rival.until {
                    rival.result = 3;
                    rival.at = now;
                    self.pending[other] = None;
                }
            }
        }
        item.at = now;
        self.changes.insert(id, item);
        self.pending[usize::from(role - 1)] = None;
        true
    }
}

pub struct Offices<'a>(pub(super) &'a WorldRegistry);
#[service]
impl Offices<'_> {
    #[export]
    pub fn schedule(&mut self, role: u8, next: ActorId, epoch: u32, resign: bool) -> Option<u64> {
        let now = clean();
        if self.0.members.contains(&next) || next == self.0.project || next == exec::program_id() {
            return None;
        }
        self.0
            .polity
            .borrow_mut()
            .as_mut()?
            .schedule(msg::source(), role, next, epoch, resign, now)
    }
    #[export]
    pub fn finish(&mut self, role: u8, id: u64, cancel: bool) -> bool {
        let now = clean();
        self.0
            .polity
            .borrow_mut()
            .as_mut()
            .is_some_and(|g| g.finish(msg::source(), role, id, cancel, now))
    }
    #[export]
    pub fn current(&self, role: u8) -> Option<(ActorId, u32, Option<u64>, u64)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let (who, epoch) = g.office(role)?;
        Some((
            who,
            epoch,
            g.pending(role, exec::block_height()),
            g.changes.len() as u64,
        ))
    }
    #[export]
    pub fn change(&self, id: u64) -> Option<(u8, ActorId, ActorId, u32, bool, u32, u32, u8, u32)> {
        let state = self.0.polity.borrow();
        let g = state.as_ref()?;
        let c = g.changes.get(&id)?;
        Some((
            c.role,
            c.from,
            c.next,
            c.epoch,
            c.resign,
            c.ready,
            c.until,
            g.status(c, exec::block_height()),
            c.at,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn a(n: u8) -> ActorId {
        ActorId::new([n; 32])
    }
    fn new() -> Polity {
        solo([a(2), a(3)])
    }
    fn solo(committee: [ActorId; 2]) -> Polity {
        Polity::new(
            (a(1), committee, [7; 32], [8; 32]),
            [[4; 32], [5; 32], [6; 32]],
            [a(10), a(11)],
            a(12),
            [13; 32],
        )
    }
    const WORLD_KEY: (Hash, ActorId, ActorId) =
        ([15; 32], ActorId::new([10; 32]), ActorId::new([14; 32]));
    #[test]
    fn approvals_cannot_be_stockpiled_to_block_civic_handover() {
        let mut p = new();
        let id = p.open(WORLD_KEY, GRANT, [9; 32], 1, false).unwrap();
        let (saved, bytes) = p.archive.get(&1).unwrap();
        assert_eq!(saved, &id);
        assert_eq!(&Hasher::digest(bytes)[..], &id);
        p.delivery = 20;
        assert!(!p.motions[&id].live(&p, 20));
        assert!(p.open(WORLD_KEY, GRANT, [9; 32], 19, false).is_none());
        let fresh = p.open(WORLD_KEY, GRANT, [9; 32], 20, false).unwrap();
        assert_ne!(fresh, id);
        assert!(p.motions[&fresh].live(&p, 20));
        assert_eq!(p.archive[&1].0, id);
    }
    #[test]
    fn authority_and_scope_are_bound_even_when_members_overlap() {
        let mut p = new();
        let id = p.open(WORLD_KEY, GRANT, [9; 32], 10, false).unwrap();
        assert_ne!(
            id,
            new().open(WORLD_KEY, GRANT, [8; 32], 10, false).unwrap()
        );
        assert_ne!(
            id,
            new()
                .open(([99; 32], a(10), a(14)), GRANT, [9; 32], 10, false)
                .unwrap()
        );
        let mut m = p.motions[&id].clone();
        for other in [2, 3, 10, 11, 12] {
            assert!(!m.sign(&p, a(other), 3, 11));
        }
        assert!(!m.sign(&p, a(1), 0, 11));
        assert!(!m.sign(&p, a(1), 3, 110));
        assert!(m.sign(&p, a(1), 3, 11));
        assert_eq!(m.ready, 17);
        assert!(!m.sign(&p, a(1), 3, 15));
        assert!(m.live(&p, 109));
        assert!(!m.live(&p, 110));
        assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 11, true).is_none());
        assert!(p.open(WORLD_KEY, 4, [9; 32], 11, false).is_none());
    }
    #[test]
    fn concurrent_handoffs_do_not_revive_or_steal_the_other_office() {
        let mut p = new();
        assert_eq!(p.schedule(a(20), TECH, a(20), 1, false, 1), None);
        assert_eq!(p.schedule(a(1), TECH, a(2), 1, false, 1), None);
        assert_eq!(p.schedule(a(1), 0, a(20), 1, false, 1), None);
        let id = p.schedule(a(1), TECH, a(20), 1, true, 1).unwrap();
        assert_eq!(p.schedule(a(1), TECH, a(21), 1, false, 2), None);
        let rival = p.schedule(a(1), WORLD, a(20), 1, false, 2).unwrap();
        assert!(!p.finish(a(20), TECH, id, true, 3));
        assert!(!p.finish(a(30), TECH, id, false, 6));
        assert!(!p.finish(a(30), WORLD, id, false, 7));
        assert!(p.finish(a(30), TECH, id, false, 7));
        assert_eq!(p.epoch, 2);
        assert_eq!(p.changes[&rival].result, 3);
        assert!(p.changes[&id].resign);
        assert!(!p.finish(a(30), TECH, id, false, 8));
        assert_eq!(p.schedule(a(1), TECH, a(21), 2, false, 8), None);
        let second = p.schedule(a(20), TECH, a(21), 2, false, 8).unwrap();
        assert!(p.finish(a(30), TECH, second, false, 14));
        assert!(!p.finish(a(30), WORLD, rival, false, 15));
        assert_eq!(p.leader, a(1));
    }
    #[test]
    fn leader_change_preserves_founder_and_fences_old_proposals() {
        let mut p = new();
        let stale = p.open(WORLD_KEY, GRANT, [7; 32], 1, false).unwrap();
        let id = p.schedule(a(1), WORLD, a(20), 1, false, 1).unwrap();
        assert!(p.finish(a(1), WORLD, id, true, 2));
        assert_eq!(p.changes[&id].result, 2);
        let next = p.schedule(a(1), WORLD, a(22), 1, true, 2).unwrap();
        assert!(!p.finish(a(3), WORLD, id, false, 9));
        assert!(p.finish(a(3), WORLD, next, false, 9));
        assert_eq!(
            (p.leader, p.leader_epoch, p.founder, p.tech),
            (a(22), 2, a(1), a(1))
        );
        assert!(!p.motions[&stale].live(&p, 10));
        let fresh = p.open(WORLD_KEY, GRANT, [7; 32], 10, false).unwrap();
        let mut m = p.motions[&fresh].clone();
        assert!(!m.sign(&p, a(1), 3, 10));
        assert!(!m.sign(&p, a(1), WORLD, 10));
        assert!(m.sign(&p, a(1), TECH, 10));
        assert!(m.sign(&p, a(22), WORLD, 10));
        assert!(m.quorum());
        p.stage = 2;
        assert!(p.office(WORLD).is_none());
        assert_eq!(p.schedule(a(22), WORLD, a(30), 2, false, 11), None);
    }
    #[test]
    fn handoff_expiry_and_delivery_use_exclusive_upper_bounds() {
        let mut p = new();
        let id = p.schedule(a(1), TECH, a(20), 1, false, 1).unwrap();
        assert!(!p.finish(a(3), TECH, id, false, 101));
        assert_eq!(p.status(&p.changes[&id], 101), 3);
        let next = p.schedule(a(1), TECH, a(20), 1, false, 102).unwrap();
        p.delivery = 120;
        assert!(!p.finish(a(3), TECH, next, false, 119));
        assert!(p.finish(a(3), TECH, next, false, 120));
        assert_eq!(p.stage, 1);
    }
    #[test]
    fn empty_committee_cannot_receive_authority() {
        let mut p = solo([ActorId::zero(); 2]);
        p.enrollment.insert(1, (a(20), 1, 1, 300));
        p.enrollment.insert(2, (a(21), 1, 1, 300));
        for (token, actor) in [(1, 20), (2, 21)] {
            assert!(!p.cast(1, 0, [0; 32], token, a(actor), 1, 10));
        }
        assert_eq!(p.stage, 1);
        assert!(p.ballots.is_empty());
        for action in [GRANT, REVOKE] {
            if action == REVOKE {
                p.manifest = [9; 32];
            }
            let id = p.open(WORLD_KEY, action, [9; 32], 10, false).unwrap();
            let mut m = p.motions[&id].clone();
            assert!(!m.sign(&p, ActorId::zero(), WORLD, 11));
            assert!(m.sign(&p, a(1), WORLD, 11));
            assert_eq!(m.quorum(), action == REVOKE);
            if action == GRANT {
                assert!(m.sign(&p, a(1), TECH, 12));
                assert!(m.quorum());
            }
        }
        assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 13, true).is_none());
    }
    #[test]
    #[should_panic]
    fn half_populated_committee_rejected() {
        solo([a(2), ActorId::zero()]);
    }
    #[test]
    fn committee_requires_both_seats_and_only_grants_need_review() {
        let mut p = new();
        p.stage = 2;
        for action in [GRANT, REVOKE] {
            if action == REVOKE {
                p.manifest = [9; 32];
            }
            let id = p.open(WORLD_KEY, action, [9; 32], 10, false).unwrap();
            let mut m = p.motions[&id].clone();
            assert!(!m.sign(&p, a(1), WORLD, 11));
            assert!(m.sign(&p, a(2), WORLD, 11));
            assert!(!m.sign(&p, a(2), WORLD, 12));
            assert!(!m.quorum());
            assert!(m.sign(&p, a(3), WORLD, 13));
            assert_eq!(m.quorum(), action == REVOKE);
            if action == GRANT {
                assert!(m.sign(&p, a(1), TECH, 14));
                assert!(m.quorum());
            }
        }
        assert!(p.open(WORLD_KEY, REPLACE, [9; 32], 15, true).is_none());
    }
    #[test]
    fn stage_is_never_time_driven_and_control_versions_are_not_votes() {
        let mut p = new();
        let stale = p.open(WORLD_KEY, GRANT, [7; 32], 1, false).unwrap();
        assert!(!p.cast(1, 1000, [0; 32], 1, a(2), 1, 60001));
        assert_eq!(p.stage, 1);
        p.enrollment.insert(1, (a(2), 3, 1, 300));
        p.enrollment.insert(2, (a(3), 1, 1, 300));
        p.enrollment.insert(3, (a(3), 1, 1, 59));
        let ballot = [0; 32];
        for (id, who, v, t) in [(1, 2, 3, 6), (1, 2, 2, 8), (2, 2, 1, 9), (3, 3, 1, 11)] {
            assert!(!p.cast(1, 0, ballot, id, a(who), v, t));
        }
        assert!(p.cast(1, 0, ballot, 1, a(2), 3, 12));
        assert!(!p.cast(1, 0, ballot, 1, a(2), 3, 13));
        assert!(!p.cast(1, 0, ballot, 2, a(3), 1, 60));
        assert!(p.cast(1, 1, ballot, 2, a(3), 1, 61));
        assert_eq!(p.stage, 1);
        assert!(p.cast(1, 1, ballot, 1, a(2), 3, 62));
        assert!(!p.motions[&stale].live(&p, 63));
        assert!(!p.cast(1, 1, ballot, 1, a(2), 3, 63));
        assert!(p.cast(2, 1, ballot, 2, a(3), 1, 64));
        assert!(p.cast(2, 1, ballot, 1, a(2), 3, 65));
        assert!(!p.cast(3, 1, ballot, 2, a(3), 1, 66));
        assert_eq!((p.stage, p.epoch), (3, 1));
        p.manifest = [7; 32];
        let id = p.open(WORLD_KEY, REPLACE, [7; 32], 70, true).unwrap();
        assert!(p.cast(3, 0, id, 1, a(2), 3, 71));
        assert!(p.cast(3, 0, id, 2, a(3), 1, 72));
        let mut replacement = p.motions[&id].clone();
        assert!(!replacement.quorum());
        assert!(!replacement.sign(&p, a(1), 3, 73));
        assert!(replacement.sign(&p, a(1), TECH, 74));
        assert_eq!(replacement.ready, 80);
    }
}
