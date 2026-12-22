use crate::permits::{Gate, Grant};
use crate::{delivery::Deliveries, obligation::*};
use sails_rs::{
    gstd::{exec, msg},
    prelude::*,
};

pub struct Receiver {
    route: Route,
    confirm: Header,
    closed: Header,
    gate: cell::RefCell<Gate>,
    journal: cell::RefCell<Deliveries>,
    applied: cell::Cell<u64>,
}
#[program]
impl Receiver {
    pub fn new(world: ActorId, source: ActorId, confirm: [u8; 16], closed: [u8; 16]) -> Self {
        let route = (world, source, exec::program_id(), 1);
        check_route(route);
        assert!(msg::value() == 0 && confirm != [0; 16]);
        Self {
            route,
            confirm,
            closed,
            gate: Default::default(),
            journal: Default::default(),
            applied: Default::default(),
        }
    }
    pub fn deliveries(&self) -> Inbox<'_> {
        Inbox(self)
    }
}

pub struct Inbox<'a>(&'a Receiver);
#[service]
impl Inbox<'_> {
    #[export]
    pub fn receive(&mut self, t: Ticket, phase: u8) -> bool {
        assert_eq!(msg::value(), 0);
        if msg::source() != self.0.route.1 {
            return false;
        }
        self.0
            .journal
            .borrow_mut()
            .receive(
                t,
                phase,
                self.0.route,
                exec::block_height(),
                t.3 != [255; 32],
                || {
                    self.0
                        .applied
                        .set(self.0.applied.get().checked_add(1).unwrap());
                },
            )
            .is_some()
    }
    #[export]
    pub fn relay(&mut self, key: Key) -> bool {
        assert_eq!(msg::value(), 0);
        let Some(&(t, phase)) = self.0.journal.borrow().rows.get(&key) else {
            return false;
        };
        send(self.0.route.1, self.0.confirm, t, phase, 8_000_000_000)
    }
    #[export]
    pub fn status(&self, key: Key) -> (Option<u8>, u64) {
        (
            self.0.journal.borrow().rows.get(&key).map(|r| r.1),
            self.0.applied.get(),
        )
    }

    #[export]
    pub fn permit(&mut self, grant: Grant) -> bool {
        assert_eq!(msg::value(), 0);
        self.0
            .gate
            .borrow_mut()
            .apply(grant, self.0.route, msg::source())
    }
    #[export]
    pub fn acknowledge(&mut self) -> bool {
        assert_eq!(msg::value(), 0);
        let Some(grant) = self.0.gate.borrow().status().0 else {
            return false;
        };
        if grant.6 != 0 {
            return false;
        }
        let mut payload = self.0.closed.to_vec();
        grant.encode_to(&mut payload);
        msg::send_bytes_with_gas(self.0.route.1, payload, 6_000_000_000, 0).is_ok()
    }
    #[export]
    pub fn consume(&mut self, request: (u64, u64, u64, u8, u32)) -> bool {
        assert_eq!(msg::value(), 0);
        self.0.gate.borrow_mut().use_once(msg::source(), request)
    }
    #[export]
    pub fn usage(&self) -> (u64, u32, u32) {
        let (g, n) = self.0.gate.borrow().status();
        g.map(|x| (x.4, x.6, n)).unwrap_or_default()
    }
}
