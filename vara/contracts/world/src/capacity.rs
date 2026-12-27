use crate::*;
use limits::Limits;

// Revision, scheduled at, effective from, decision, quantities. The price ledger
// is independent: a new cap must never invalidate an already paid order.
pub type Record = (u32, u32, u32, [u8; 32], Limits);
pub const INITIAL: Record = (1, 0, 0, [0; 32], (20, 64, 8, 12, 256));

impl Geography {
    pub fn capacity_at(&self, height: u32) -> Record {
        let n = self.capacities.partition_point(|row| row.2 <= height);
        self.capacities[n - 1]
    }

    pub fn survey_capacity(&self, now: u32) -> Record {
        if self.deadline == 0 {
            self.capacity_at(now)
        } else {
            self.capacities[(self.round_capacity - 1) as usize]
        }
    }

    pub fn schedule_capacity(
        &mut self,
        caller: ActorId,
        now: u32,
        decision: [u8; 32],
        parent: u32,
        start: u32,
        values: Limits,
    ) -> bool {
        let current = self.capacity_at(now);
        if caller == ActorId::zero()
            || caller != self.lifecycle.governance
            || self.lifecycle.phase(now) != 0
            || decision == [0; 32]
            || self.lifecycle.proposals.contains_key(&decision)
            || parent != current.0
            || parent == u32::MAX
            || self.capacities.len() != parent as usize
            || start <= now
            || start - now < self.lifecycle.notice_blocks
            || !limits::valid(values)
            || values == current.4
        {
            return false;
        }
        self.lifecycle.proposals.insert(decision, ());
        self.capacities
            .push((parent + 1, now, start, decision, values));
        true
    }
}

#[test]
fn notice_round_lock_and_purchase_admission_are_independent() {
    let mut g = Geography::default();
    let gov = ActorId::new([1; 32]);
    g.lifecycle.governance = gov;
    g.lifecycle.notice_blocks = 5;
    assert!(g.open_round(7));
    let row = (10, 32, 4, 4, 128);
    for bad in [
        (21, 64, 8, 8, 256),
        (1, 65, 8, 8, 256),
        (20, 19, 1, 1, 256),
        (1, 1, 9, 1, 256),
        (1, 1, 1, 1025, 4096),
        (1, 1, 1, 1024, 4097),
        (0, 1, 1, 1, 1),
        (1, 1, 0, 1, 1),
        (1, 1, 1, 0, 1),
        (1, 1, 1, 1, 0),
        INITIAL.4,
    ] {
        assert!(!g.schedule_capacity(gov, 7, [1; 32], 1, 12, bad));
    }
    assert!(!g.schedule_capacity(ActorId::zero(), 7, [1; 32], 1, 12, row));
    assert!(!g.schedule_capacity(gov, 7, [1; 32], 1, 11, row));
    assert!(g.schedule_capacity(gov, 7, [1; 32], 1, 12, row));
    assert!(!g.schedule_capacity(gov, 8, [2; 32], 1, 13, row));
    assert_eq!(g.survey_capacity(12), INITIAL);
    assert_eq!(g.capacity_at(11).4, (20, 64, 8, 12, 256));
    assert_eq!(g.capacity_at(12).4.3, 4);
    g.deadline = 0;
    assert_eq!(g.survey_capacity(12).4, row);
    assert!(!g.schedule_capacity(gov, 12, [1; 32], 2, 18, limits::HARD));
    assert!(!g.schedule_capacity(gov, 12, [2; 32], 1, 18, limits::HARD));
    assert!(g.schedule_capacity(gov, 12, [2; 32], 2, 18, limits::HARD));
    assert_eq!(g.capacity_at(12).4, row);
    assert_eq!(g.capacity_at(18).4, limits::HARD);
}
