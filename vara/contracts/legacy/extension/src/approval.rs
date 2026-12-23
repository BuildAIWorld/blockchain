use super::*;
use blake2::{Blake2b, Digest, digest::typenum::U32};

// All of these are scoped to one immutable network, origin and partition.
// Grant numbers also namespace local item serials.
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Recipe {
    Capture(Kind),
    Produce(Kind, u32, u64),
    Make(u32, u64, Kind, u64),
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Permit {
    pub issuer: ActorId,
    pub code: Hash32,
    pub interface: Hash32,
    pub configuration: Hash32,
    pub generation: u32,
    pub schema: u32,
    pub recipe: Recipe,
    pub cap: u64,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Append(Kind, Definition),
    Grant(u64, Permit),
    Revoke(u64),
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Proposal {
    pub id: u64,
    pub from: u32,
    pub until: u32,
    pub change: Change,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Technical,
    World,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Decision {
    pub proposal: Proposal,
    pub digest: Hash32,
    pub signed: [u32; 2],
    pub applied: u32,
}
#[sails_type]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Grant {
    pub terms: Permit,
    pub issued: u64,
    pub reserved: u64,
    pub revoked: u32,
}
#[sails_type]
#[derive(Clone, Copy)]
pub struct Scope {
    pub network: Hash32,
    pub origin: ActorId,
    pub partition: u32,
    pub authorities: [ActorId; 2],
    pub versions: [u32; 2],
}

impl Ledger {
    pub fn digest(&self, proposal: Proposal) -> Hash32 {
        Blake2b::<U32>::new()
            .chain_update(b"MyAIWorld/Extension/v21")
            .chain_update((self.scope, proposal).encode())
            .finalize()
            .into()
    }

    // Neither caller supplies the other role's consent. The second matching
    // decision executes synchronously, so a failed install consumes no authority.
    pub fn approve(&mut self, who: ActorId, role: Role, proposal: Proposal, now: u32) -> bool {
        let index = match role {
            Role::Technical => 0,
            Role::World => 1,
        };
        if who != self.scope.authorities[index] || proposal.id == 0 || now == 0 {
            return false;
        }
        let digest = self.digest(proposal);
        let mut decision = self
            .decisions
            .get(&proposal.id)
            .copied()
            .unwrap_or(Decision {
                proposal,
                digest,
                signed: [0; 2],
                applied: 0,
            });
        if decision.digest != digest {
            return false;
        }
        if decision.applied != 0 {
            return true;
        }
        if !(proposal.from..proposal.until).contains(&now) || !self.allowed(proposal.change) {
            return false;
        }
        if decision.signed[index] == 0 {
            decision.signed[index] = now;
        }
        if !decision.signed.contains(&0) {
            match proposal.change {
                Change::Append(kind, def) => self.register(kind, def),
                Change::Grant(id, terms) => {
                    self.grants.insert(
                        id,
                        Grant {
                            terms,
                            issued: 0,
                            reserved: 0,
                            revoked: 0,
                        },
                    );
                }
                Change::Revoke(id) => self.grants.get_mut(&id).unwrap().revoked = now,
            }
            decision.applied = now;
        }
        self.decisions.insert(proposal.id, decision);
        true
    }

    fn allowed(&self, change: Change) -> bool {
        let mode = |kind| self.catalog.get(&kind).map(|r| r.definition.mode);
        match change {
            Change::Append((category, number), def) => {
                let valid = match def.mode {
                    Mode::Output => category == RESOURCE && def.unit != 0,
                    Mode::Wild | Mode::Manufactured => category >= 10 && def.unit == 1,
                    Mode::Natural => false,
                };
                valid
                    && def.cap > 0
                    && def.manifest != [0; 32]
                    && number < u32::MAX
                    && number == self.next.get(&category).copied().unwrap_or(1)
            }
            Change::Revoke(id) => self.grants.get(&id).is_some_and(|g| g.revoked == 0),
            Change::Grant(id, p) => {
                let valid = match p.recipe {
                    Recipe::Capture(kind) => mode(kind) == Some(Mode::Wild),
                    Recipe::Produce(kind, output, amount) => {
                        mode(kind) == Some(Mode::Wild)
                            && mode((RESOURCE, output)) == Some(Mode::Output)
                            && amount != 0
                            && amount <= p.cap
                    }
                    Recipe::Make(input, amount, kind, recover) => {
                        mode((RESOURCE, input)).is_some()
                            && amount > 0
                            && recover <= amount
                            && mode(kind) == Some(Mode::Manufactured)
                    }
                };
                valid
                    && id != 0
                    && !self.grants.contains_key(&id)
                    && p.cap > 0
                    && p.issuer != ActorId::zero()
                    && p.code != [0; 32]
                    && p.interface != [0; 32]
                    && p.configuration != [0; 32]
                    && p.schema > 0
                    && p.generation > 0
            }
        }
    }
}
