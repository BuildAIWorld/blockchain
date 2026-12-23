// Model one fixed, disjoint scope. Short integers stand for distinct addresses,
// code IDs and commitments. Separate steps can be delayed or delivered again.
use std::collections::BTreeSet;

type Height = u64;
type Actor = u32;
const COUNCIL: Actor = 1;
const EMERGENCY: Actor = 2;
const TREASURY: Actor = 3;
const REGISTRY: Actor = 4;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Scope {
    network: u32,
    origin: Actor,
    module: u16,
    region: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Writer {
    program: Actor,
    code: u32,
    schema: u16,
    epoch: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Plan {
    scope: Scope,
    proposal: u64,
    source: Writer,
    target: Writer,
    stop: Height,
    deadline: Height,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Proof {
    plan: Plan,
    digest: u32,
}

// The old ledger is the sole authority on whether it sealed before expiry.
// Neither the registry nor the target infers a decision from a missing reply.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Active,
    Notice(Plan),
    Staged(Proof),
    Sealed(Proof),
}

struct Handoff {
    scope: Scope,
    old: Writer,
    phase: Phase,
    used: BTreeSet<u64>,
    route: Writer,
    activated: Option<Proof>,
    governance: Option<Actor>,
}

impl Handoff {
    fn propose(&mut self, sender: Actor, plan: Plan, now: Height) -> bool {
        if self.governance != Some(sender)
            || self.phase != Phase::Active
            || plan.scope != self.scope
            || plan.source != self.old
            || plan.source.epoch.checked_add(1) != Some(plan.target.epoch)
            || [0, self.old.program, sender, EMERGENCY, TREASURY, REGISTRY]
                .contains(&plan.target.program)
            || plan.target.code == 0
            || plan.target.schema == 0
            || now >= plan.stop
            || plan.stop >= plan.deadline
            || plan.proposal == 0
            || !self.used.insert(plan.proposal)
        {
            return false;
        }
        self.phase = Phase::Notice(plan);
        true
    }

    fn writers(&self, now: Height) -> (bool, bool) {
        let old = match self.phase {
            Phase::Active => true,
            Phase::Notice(p) => now < p.stop,
            Phase::Staged(_) | Phase::Sealed(_) => false,
        };
        (old, self.activated.is_some())
    }

    // "clean" represents the full reconciliation and drain tests of the ledger.
    fn stage(&mut self, now: Height, clean: bool, digest: u32) -> Option<Proof> {
        let Phase::Notice(plan) = self.phase else {
            return None;
        };
        if now < plan.stop || now >= plan.deadline || !clean || digest == 0 {
            return None;
        }
        let proof = Proof { plan, digest };
        self.phase = Phase::Staged(proof);
        Some(proof)
    }

    fn expire(&mut self, now: Height) -> bool {
        let plan = match self.phase {
            Phase::Notice(p) | Phase::Staged(Proof { plan: p, .. }) => p,
            _ => return false,
        };
        if now < plan.deadline {
            return false;
        }
        self.phase = Phase::Active;
        true
    }

    // The candidate has reconstructed an inert copy. The source rechecks its
    // own digest, the approved target's identity and the candidate's receipt.
    fn seal(
        &mut self,
        now: Height,
        verified_target: Writer,
        receipt: Proof,
        current_digest: u32,
    ) -> bool {
        if self.phase != Phase::Staged(receipt)
            || now >= receipt.plan.deadline
            || verified_target != receipt.plan.target
            || current_digest != receipt.digest
        {
            return false;
        }
        self.phase = Phase::Sealed(receipt);
        true
    }

    fn publish(&mut self, sender: Actor, proof: Proof) -> bool {
        if sender != self.old.program
            || self.phase != Phase::Sealed(proof)
            || self.route != proof.plan.source
        {
            return false;
        }
        self.route = proof.plan.target;
        true
    }

    fn activate(&mut self, sender: Actor, proof: Proof) -> bool {
        if sender != REGISTRY
            || self.phase != Phase::Sealed(proof)
            || self.route != proof.plan.target
            || self.activated.is_some()
        {
            return false;
        }
        self.activated = Some(proof);
        true
    }
}

fn setup() -> (Handoff, Plan) {
    let scope = Scope {
        network: 5,
        origin: 6,
        module: 1,
        region: 0,
    };
    let old = Writer {
        program: 7,
        code: 8,
        schema: 8,
        epoch: 1,
    };
    let target = Writer {
        program: 9,
        code: 10,
        schema: 9,
        epoch: 2,
    };
    (
        Handoff {
            scope,
            old,
            phase: Phase::Active,
            used: BTreeSet::new(),
            route: old,
            activated: None,
            governance: Some(COUNCIL),
        },
        Plan {
            scope,
            proposal: 11,
            source: old,
            target,
            stop: 100,
            deadline: 150,
        },
    )
}

#[test]
fn only_an_installed_governance_can_propose_for_the_exact_scope() {
    let (mut h, p) = setup();
    h.governance = None;
    for sender in [COUNCIL, EMERGENCY, TREASURY, REGISTRY] {
        assert!(!h.propose(sender, p, 90))
    }
    h.governance = Some(COUNCIL);
    for sender in [EMERGENCY, TREASURY, REGISTRY] {
        assert!(!h.propose(sender, p, 90))
    }
    for scope in [
        Scope {
            network: 11,
            ..p.scope
        },
        Scope {
            origin: 12,
            ..p.scope
        },
        Scope {
            module: 2,
            ..p.scope
        },
        Scope {
            region: 1,
            ..p.scope
        },
    ] {
        assert!(!h.propose(COUNCIL, Plan { scope, ..p }, 90))
    }
    let stale = Writer {
        epoch: 0,
        ..p.source
    };
    assert!(!h.propose(COUNCIL, Plan { source: stale, ..p }, 90));
    assert!(h.propose(COUNCIL, p, 90));
    assert!(!h.propose(COUNCIL, Plan { proposal: 12, ..p }, 91));
}

#[test]
fn late_acknowledgement_cannot_resurrect_an_aborted_handoff() {
    let (mut h, p) = setup();
    assert!(h.propose(COUNCIL, p, 80));
    assert_eq!(h.writers(99), (true, false));
    assert_eq!(h.stage(99, true, 31), None);
    assert_eq!(h.writers(100), (false, false));
    assert_eq!(h.stage(100, false, 31), None);
    let proof = h.stage(101, true, 31).unwrap();
    assert!(!h.expire(149));
    assert!(!h.seal(150, p.target, proof, 31));
    assert!(h.expire(150));
    assert_eq!(h.writers(151), (true, false));
    let later = Plan {
        stop: 180,
        deadline: 220,
        ..p
    };
    assert!(!h.propose(COUNCIL, later, 160));
    assert!(h.propose(
        COUNCIL,
        Plan {
            proposal: 12,
            ..later
        },
        160
    ));
    h.stage(181, true, 31).unwrap();
    assert!(!h.seal(182, p.target, proof, 31));
    assert!(!h.publish(p.source.program, proof));
    assert!(!h.activate(REGISTRY, proof));
}

#[test]
fn mismatched_code_or_checkpoint_cannot_commit() {
    let (mut h, p) = setup();
    h.propose(COUNCIL, p, 80);
    let proof = h.stage(100, true, 31).unwrap();
    assert!(!h.seal(
        110,
        Writer {
            code: 999,
            ..p.target
        },
        proof,
        31
    ));
    assert!(!h.seal(
        110,
        p.target,
        Proof {
            digest: 32,
            ..proof
        },
        31
    ));
    assert!(!h.seal(110, p.target, proof, 32));
    assert_eq!(h.route, p.source);
    assert_eq!(h.writers(110), (false, false));
}

#[test]
fn all_message_orders_and_retries_keep_at_most_one_writer() {
    // Exhaust every length-five trace of seal, publish, activate and timeout.
    // The first three deliveries occur before the deadline; the last two after it.
    for mut trace in 0..4usize.pow(5) {
        let (mut h, p) = setup();
        h.propose(COUNCIL, p, 80);
        let proof = h.stage(100, true, 31).unwrap();
        for now in [101, 110, 149, 150, 999] {
            match trace % 4 {
                0 => h.seal(now, p.target, proof, 31),
                1 => h.publish(p.source.program, proof),
                2 => h.activate(REGISTRY, proof),
                _ => h.expire(now),
            };
            trace /= 4;
            assert_ne!(h.writers(now), (true, true));
            if h.activated.is_some() {
                assert_eq!(h.route, p.target)
            }
        }
        if matches!(h.phase, Phase::Sealed(_)) {
            assert!(!h.expire(1000));
            h.publish(p.source.program, proof);
            h.activate(REGISTRY, proof);
            assert_eq!(h.writers(1000), (false, true));
            assert!(!h.activate(REGISTRY, proof));
        } else {
            h.expire(1000);
            assert_eq!(h.writers(1000), (true, false));
        }
    }
}

#[test]
fn sealed_source_retries_only_the_approved_route_and_other_regions_stay_open() {
    let (mut h, p) = setup();
    let (mut other, _) = setup();
    other.scope.region = 2;
    assert!(h.propose(COUNCIL, p, 80));
    let proof = h.stage(100, true, 31).unwrap();
    assert_eq!(other.writers(100), (true, false));
    assert!(h.seal(149, p.target, proof, 31));
    assert!(!h.expire(150));
    assert_eq!(h.writers(151), (false, false));
    assert!(!h.publish(EMERGENCY, proof));
    assert!(!h.publish(
        p.source.program,
        Proof {
            digest: 32,
            ..proof
        }
    ));
    assert!(!other.publish(p.source.program, proof));
    assert!(h.publish(p.source.program, proof));
    assert!(!h.publish(p.source.program, proof));
    assert!(!h.activate(p.source.program, proof));
    assert_eq!(h.writers(160), (false, false));
    assert!(h.activate(REGISTRY, proof));
    assert_eq!(h.writers(161), (false, true));
    assert_eq!(other.writers(161), (true, false));
}
