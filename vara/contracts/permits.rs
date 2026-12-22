// Scope per resident and target. A zero limit closes the previous grant.
// An acknowledgement is tied to the exact directive, not just the controller epoch.
use crate::obligation::Route;
use sails_rs::prelude::*;

pub type Grant = (Route, u64, ActorId, u64, u64, u8, u32); // route, subject, controller, epoch, sequence, action, limit

#[derive(Default)]
pub struct Gate {
    current: Option<Grant>,
    consumed: u32,
}
impl Gate {
    pub fn apply(&mut self, grant: Grant, route: Route, caller: ActorId) -> bool {
        let (issued, who, wallet, epoch, sequence, action, _) = grant;
        if caller != route.1
            || issued != route
            || who == 0
            || wallet == ActorId::zero()
            || epoch == 0
            || sequence == 0
            || action == 0
        {
            return false;
        }
        if let Some(old) = self.current {
            if old == grant {
                return true;
            }
            if old.0 != issued
                || old.1 != who
                || old.3 > epoch
                || old.4 >= sequence
                || (epoch == old.3 && wallet != old.2)
            {
                return false;
            }
        }
        self.current = Some(grant);
        self.consumed = 0;
        true
    }
    pub fn use_once(&mut self, wallet: ActorId, request: (u64, u64, u64, u8, u32)) -> bool {
        let Some((_, id, who, epoch, seq, action, limit)) = self.current else {
            return false;
        };
        if who != wallet
            || self.consumed >= limit
            || request != (id, epoch, seq, action, self.consumed + 1)
        {
            return false;
        }
        self.consumed += 1;
        true
    }
    pub fn status(&self) -> (Option<Grant>, u32) {
        (self.current, self.consumed)
    }
}

pub struct Barrier {
    outstanding: collections::BTreeMap<ActorId, Grant>,
    conflict: bool,
}
impl Barrier {
    pub fn close(directives: &[Grant]) -> Self {
        let mut next = Self {
            outstanding: Default::default(),
            conflict: false,
        };
        let &(route, id, owner, epoch, sequence, _, _) = directives.first().expect("no targets");
        for &grant in directives {
            let ((world, issuer, target, _), subject, wallet, version, seq, _, limit) = grant;
            assert!(limit == 0 && world == route.0 && issuer == route.1);
            assert_eq!(
                (subject, wallet, version, seq),
                (id, owner, epoch, sequence)
            );
            assert!(next.outstanding.insert(target, grant).is_none());
        }
        next
    }
    pub fn ack(&mut self, caller: ActorId, grant: Grant, conflict: bool) -> bool {
        if self.outstanding.get(&caller) != Some(&grant) {
            return false;
        }
        self.outstanding.remove(&caller);
        self.conflict |= conflict;
        true
    }
    pub fn ready(&self) -> bool {
        self.outstanding.is_empty() && !self.conflict
    }
}
