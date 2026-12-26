use super::*;

#[derive(Default, Clone)]
pub(super) struct Ballot {
    // Immutable accepted signatures. One wallet and one permanent resident per ballot.
    pub(super) votes: Vec<(u64, ActorId, u64, u32)>,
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
pub(super) struct Motion {
    pub(super) action: u8,
    pub(super) manifest: Hash,
    pub(super) tech_epoch: u32,
    leader_epoch: u32,
    pub(super) stage: u8,
    pub(super) until: u32,
    pub(super) ready: u32,
    pub(super) technical: Option<ActorId>,
    pub(super) world: Vec<ActorId>,
    pub(super) residents: Ballot,
    pub(super) done: u32,
}
impl Motion {
    pub(super) fn live(&self, g: &Polity, now: u32) -> bool {
        self.done == 0
            // A batch of pre-signed renewals cannot roll the delivery fence
            // forward indefinitely. A fresh vote and notice must fit between.
            && (self.action!=GRANT || self.until.saturating_sub(g.window_blocks())>=g.delivery)
            && self.stage == g.stage
            && self.leader_epoch == g.leader_epoch
            && now < self.until
            && (self.action == REVOKE || self.tech_epoch == g.epoch)
    }
    pub(super) fn quorum(&self) -> bool {
        (self.action == REVOKE || self.technical.is_some())
            && match self.stage {
                1 => self.world.len() == 1,
                2 => self.world.len() == 2,
                3 => self.residents.votes.len() == 2,
                _ => false,
            }
    }
    fn notice(&mut self, notice_blocks: u32, now: u32) {
        if self.ready == 0 && self.quorum() {
            self.ready = now.saturating_add(notice_blocks);
        }
    }
    pub(super) fn sign(&mut self, g: &Polity, who: ActorId, mask: u8, now: u32) -> bool {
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
        self.notice(g.notice_blocks(), now);
        true
    }
}

impl Polity {
    pub(super) fn cast(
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
            || now < start.saturating_add(self.notice_blocks())
            || now >= until
            || stage != self.stage
        {
            return false;
        }
        let voter = (token, wallet, epoch, now);
        if hash == [0; 32] {
            let term = self.term_blocks();
            if self.committee.contains(&ActorId::zero())
                || stage >= 3
                || round != now / term
                || now < self.delivery
                || until / term <= round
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
            m.notice(self.notice_blocks(), now);
            self.motions.insert(hash, m);
            true
        }
    }
    pub(super) fn open(
        &mut self,
        world: (Hash, ActorId, ActorId),
        action: u8,
        manifest: Hash,
        now: u32,
        revoked: bool,
    ) -> Option<Hash> {
        let until = now.checked_add(self.window_blocks())?;
        if manifest == [0; 32]
            || !(match action {
                GRANT => {
                    !revoked
                        && now >= self.delivery
                        && (self.manifest == [0; 32] || self.manifest == manifest)
                }
                REVOKE => !revoked && self.manifest == manifest,
                LIMITS => {
                    matches!(self.stage, 2 | 3)
                        && limit_terms(manifest).is_some_and(|(_, start, _)| {
                            start.saturating_sub(now) > self.notice_blocks().saturating_mul(2)
                        })
                }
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
            self.notice_blocks(),
            self.delivery_blocks(),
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
