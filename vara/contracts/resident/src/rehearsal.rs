use crate::permits::{Barrier, Grant};
use crate::{decision::Journal, obligation::*};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

pub struct Sender {
    route: Route,
    receive: Header,
    project: ActorId,
    permit: Header,
    directive: cell::Cell<Option<Grant>>,
    fence: cell::RefCell<Option<Barrier>>,
    counter: cell::Cell<u64>,
    journal: cell::RefCell<Journal>,
    controller: cell::Cell<(ActorId, u64)>,
    stopped: cell::Cell<bool>,
}
#[program]
impl Sender {
    pub fn new(
        world: ActorId,
        target: ActorId,
        receive: [u8; 16],
        project: ActorId,
        permit: [u8; 16],
    ) -> Self {
        let route = (world, exec::program_id(), target, 1);
        check_route(route);
        assert!(msg::value() == 0 && receive != [0; 16] && project != ActorId::zero());
        Self {
            route,
            receive,
            project,
            permit,
            directive: Default::default(),
            fence: Default::default(),
            counter: Default::default(),
            journal: Default::default(),
            controller: cell::Cell::new((msg::source(), 1)),
            stopped: Default::default(),
        }
    }
    pub fn decisions(&self) -> Decisions<'_> {
        Decisions(self)
    }
}

pub struct Decisions<'a>(&'a Sender);
fn free() {
    assert_eq!(msg::value(), 0)
}
#[service]
impl Decisions<'_> {
    #[export]
    pub fn begin(&mut self, nonce: u128, terms: Terms, digest: [u8; 32]) -> CommandReply<bool> {
        let caller = msg::source();
        let key = (caller, nonce);
        let t = (key, self.0.route, terms, digest);
        let (action, subject, epoch, rule, _, quote) = terms;
        let ok = !self.0.stopped.get()
            && subject == 1
            && (1..=3).contains(&action)
            && rule == 1
            && self.0.controller.get() == (caller, epoch)
            && msg::value() == quote
            && self
                .0
                .journal
                .borrow_mut()
                .reserve(t, self.0.route, exec::block_height());
        CommandReply::new(ok).with_value(if ok { 0 } else { msg::value() })
    }
    #[export]
    pub fn relay(&mut self, key: Key) -> bool {
        free();
        let mut j = self.0.journal.borrow_mut();
        j.expire(key, exec::block_height());
        let Some(&(ticket, phase, _)) = j.rows.get(&key) else {
            return false;
        };
        matches!(phase, PREPARE | CANCEL | COMMIT)
            && send(self.0.route.2, self.0.receive, ticket, phase, 8_000_000_000)
    }
    #[export]
    pub fn confirm(&mut self, t: Ticket, phase: u8) -> bool {
        free();
        let allowed = !self.0.stopped.get() && self.0.controller.get() == (t.0.0, t.2.2);
        msg::source() == self.0.route.2
            && self
                .0
                .journal
                .borrow_mut()
                .acknowledge(t, phase, exec::block_height(), allowed)
    }
    #[export]
    pub fn pay(&mut self, key: Key) -> bool {
        free();
        self.0
            .journal
            .borrow_mut()
            .pay(key, self.0.project, |to, value| {
                msg::send_bytes_with_gas(to, [], 0, value).is_ok()
            })
    }
    #[export]
    pub fn rotate(&mut self, next: ActorId) -> bool {
        free();
        let (current, epoch) = self.0.controller.get();
        if self.0.directive.get().is_some()
            && !self.0.fence.borrow().as_ref().is_some_and(Barrier::ready)
        {
            return false;
        }
        if current != msg::source()
            || next == ActorId::zero()
            || current == next
            || self.0.journal.borrow().pending(1)
        {
            return false;
        }
        self.0.directive.set(None);
        self.0.fence.replace(None);
        self.0.controller.set((next, epoch.checked_add(1).unwrap()));
        true
    }
    #[export]
    pub fn stop(&mut self) -> bool {
        free();
        if self.0.directive.get().is_some() || msg::source() != self.0.controller.get().0 {
            return false;
        }
        self.0.stopped.set(true);
        true
    }
    #[export]
    pub fn status(&self, key: Key) -> Option<(u8, bool)> {
        self.0
            .journal
            .borrow()
            .rows
            .get(&key)
            .map(|&(_, phase, sent)| (phase, sent))
    }
    #[export]
    pub fn control(&self) -> (ActorId, u64, bool, bool) {
        let (caller, epoch) = self.0.controller.get();
        (
            caller,
            epoch,
            self.0.stopped.get(),
            self.0.journal.borrow().pending(1),
        )
    }

    #[export]
    pub fn issue(&mut self, close: bool) -> bool {
        free();
        let (controller, epoch) = self.0.controller.get();
        if controller != msg::source()
            || self.0.stopped.get()
            || self.0.fence.borrow().is_some()
            || self.0.directive.get().is_some() != close
        {
            return false;
        }
        let seq = self.0.counter.get().checked_add(1).unwrap();
        let grant = (
            self.0.route,
            1,
            controller,
            epoch,
            seq,
            1,
            if close { 0 } else { 8 },
        );
        self.0.counter.set(seq);
        self.0.directive.set(Some(grant));
        if close {
            self.0.fence.replace(Some(Barrier::close(&[grant])));
        }
        self.resend()
    }
    #[export]
    pub fn resend(&mut self) -> bool {
        free();
        let Some(grant) = self.0.directive.get() else {
            return false;
        };
        let mut payload = self.0.permit.to_vec();
        grant.encode_to(&mut payload);
        msg::send_bytes_with_gas(self.0.route.2, payload, 6_000_000_000, 0).is_ok()
    }
    #[export]
    pub fn closed(&mut self, grant: Grant) -> bool {
        free();
        self.0
            .fence
            .borrow_mut()
            .as_mut()
            .is_some_and(|f| f.ack(msg::source(), grant, false))
    }
}
