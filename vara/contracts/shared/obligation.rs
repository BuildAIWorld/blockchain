// Shared wire format. Local journals and business validation belong to each program.
use sails_rs::prelude::*;

pub type Key = (ActorId, u128); // Original payer and nonce.
pub type Route = (ActorId, ActorId, ActorId, u32); // World, issuer, recipient, generation.
pub type Terms = (u8, u64, u64, u32, u32, u128); // Action, subject, epoch, rule, expiry, quote.
pub type Ticket = (Key, Route, Terms, [u8; 32]);
pub type Header = [u8; 16];

pub const PREPARE: u8 = 1;
pub const COMMIT: u8 = 2;
pub const CANCEL: u8 = 3;
pub const APPLIED: u8 = 4;
pub const ABORTED: u8 = 5;

pub fn valid(t: Ticket, route: Route) -> bool {
    let ((payer, nonce), target, (action, subject, epoch, rule, until, _), digest) = t;
    target == route
        && payer != ActorId::zero()
        && nonce != 0
        && action != 0
        && subject != 0
        && epoch != 0
        && rule != 0
        && until != 0
        && digest != [0; 32]
}

pub fn check_route(route: Route) {
    let (world, from, to, generation) = route;
    assert!(world != ActorId::zero() && generation != 0);
    assert!(from != ActorId::zero() && to != ActorId::zero() && from != to);
}

pub fn send(to: ActorId, method: Header, t: Ticket, phase: u8, gas: u64) -> bool {
    let mut payload = method.to_vec();
    (t, phase).encode_to(&mut payload);
    sails_rs::gstd::msg::send_bytes_with_gas(to, payload, gas, 0).is_ok()
}
