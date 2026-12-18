#![cfg_attr(target_arch = "wasm32", no_std)]
use sails_rs::meta::ProgramMeta;
mod map;
use map::*;
use sails_rs::{
    gstd::{exec, msg},
    meta::{SailsMessageHeader, ServiceMeta},
    prelude::*,
};

pub struct Atlas {
    passport: ActorId,
    treasury: [ActorId; 2],
    operator: ActorId,
    countries: [cell::RefCell<Country>; 2],
}
#[program]
impl Atlas {
    pub fn new(passport: ActorId, aurora: ActorId, solara: ActorId, operator: ActorId) -> Self {
        assert!(![passport, aurora, solara, operator].contains(&ActorId::zero()));
        Self {
            passport,
            treasury: [aurora, solara],
            operator,
            countries: Default::default(),
        }
    }
    pub fn land(&self) -> Land<'_> {
        Land(self)
    }
}
pub struct Land<'a>(&'a Atlas);

// Pinned Sails Passport(country, owner) ABI. No game server or client attestations.
async fn has_passport(program: ActorId, country: u8, owner: ActorId) -> bool {
    let mut header = sails_rs::hex::decode("474d0110378145efb61134e903000000").unwrap();
    let mut input = header.clone();
    (country, owner).encode_to(&mut input);
    let Ok(pending) = msg::send_bytes_with_gas_for_reply(program, input, 3_000_000_000, 0, 0)
    else {
        return false;
    };
    let Ok(reply) = pending.await else {
        return false;
    };
    header[14] = 1;
    if !reply.starts_with(&header) {
        return false;
    }
    type Book = Option<(u32, u64, String, u8, String)>;
    matches!(Book::decode(&mut &reply[16..]), Ok(Some((1.., _, _, _, _))))
}

fn schedule(country: u8, round: u32) {
    let entry = Land::METHODS
        .iter()
        .find(|m| m.name == "Settle")
        .unwrap()
        .entry_id;
    let mut payload =
        SailsMessageHeader::v1(Atlas::SERVICES[0].1.interface_id(), entry, 0).to_bytes();
    (country, round).encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, 22_000_000_000, 0, WINDOW)
        .expect("schedule");
}

fn pay(owner: ActorId, amount: u128) {
    if amount != 0 {
        msg::send_bytes_with_gas(owner, [], 0, amount).expect("payment");
    }
}

#[service]
impl Land<'_> {
    #[export]
    pub fn config(&self) -> (ActorId, u16, u16, u128, u128, u32, u8, Vec<u16>) {
        (
            self.0.passport,
            WIDTH,
            HEIGHT,
            FULL,
            PUBLIC,
            WINDOW,
            MAX_BATCH as u8,
            (0..WIDTH * HEIGHT).filter(|id| origin(*id)).collect(),
        )
    }

    #[export]
    pub fn snapshot(
        &self,
        country: u8,
        owner: ActorId,
    ) -> (
        u32,
        u32,
        u16,
        u16,
        Vec<(u16, ActorId, bool, i8, u16, u16, u32)>,
        Vec<u16>,
        Option<(u32, Vec<u16>, u128)>,
        u32,
    ) {
        let state = self.0.countries[country as usize].borrow();
        let plots = state
            .plots
            .iter()
            .map(|(&id, p)| {
                (
                    id,
                    p.discoverer,
                    p.private,
                    p.elevation,
                    p.wood,
                    p.ore,
                    p.round,
                )
            })
            .collect();
        (
            state.round,
            state.deadline,
            state.wood,
            state.ore,
            plots,
            state.pending.get(&owner).cloned().unwrap_or_default(),
            state.last.get(&owner).cloned(),
            exec::block_height(),
        )
    }

    #[export]
    pub fn evidence(&self, country: u8, round: u32) -> Option<([u8; 32], u32)> {
        self.0.countries[country as usize]
            .borrow()
            .evidence
            .get(&round)
            .copied()
    }

    #[export]
    pub async fn register(&mut self, country: u8, round: u32, ids: Vec<u16>) -> CommandReply<u32> {
        let owner = msg::source();
        let value = msg::value();
        if country >= 2
            || ids.is_empty()
            || ids.len() > MAX_BATCH
            || value != FULL * ids.len() as u128
            || !has_passport(self.0.passport, country, owner).await
        {
            return CommandReply::new(0).with_value(value);
        }
        // Check the live round after the asynchronous passport reply. No borrow crosses await.
        let now = exec::block_height();
        let mut state = self.0.countries[country as usize].borrow_mut();
        let accepted = state.accept(owner, round, now, ids);
        if accepted.is_empty() {
            return CommandReply::new(0).with_value(value);
        }
        if state.pending.is_empty() {
            schedule(country, round);
            state.deadline = now + WINDOW;
        }
        let refund = value - FULL * accepted.len() as u128;
        state.pending.insert(owner, accepted);
        CommandReply::new(round).with_value(refund)
    }

    #[export]
    pub fn settle(&mut self, country: u8, round: u32) {
        assert_eq!(msg::source(), exec::program_id());
        let mut state = self.0.countries[country as usize].borrow_mut();
        if state.round != round || state.deadline == 0 || exec::block_height() < state.deadline {
            return;
        }
        let mut subject = [0u8; 32];
        subject[0] = country;
        subject[1..5].copy_from_slice(&round.to_le_bytes());
        let (seed, source_height) = exec::random(subject).expect("dev randomness");
        let (revenue, refunds) = state.settle(seed, source_height);
        for (account, amount) in refunds {
            pay(account, amount)
        }
        pay(self.0.treasury[country as usize], revenue * 4 / 5);
        pay(self.0.operator, revenue / 5);
    }

    // Fail closed if scheduled execution fails. Never let a caller reroll the result.
    #[export]
    pub fn expire(&mut self, country: u8, round: u32) {
        let mut state = self.0.countries[country as usize].borrow_mut();
        if state.round != round
            || state.deadline == 0
            || exec::block_height() < state.deadline + WINDOW
        {
            return;
        }
        for (owner, ids) in mem::take(&mut state.pending) {
            pay(owner, FULL * ids.len() as u128);
            state.last.insert(owner, (round, ids, 0));
        }
        state.deadline = 0;
        state.round += 1;
    }
}
