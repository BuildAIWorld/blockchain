#![cfg_attr(target_arch = "wasm32", no_std)]
mod development;
mod exploration;
mod grid;
#[path = "../../identity_fee.rs"]
mod identity_fee;
use identity_fee::{IDENTITY_FEE, MODEL_COUNT, RULE_VERSION};
mod migration;
mod protocol;
mod receipts;
mod residents;
mod transfers;
type TokenId = u64;
mod resources;
#[cfg(test)]
mod tests;
mod title;
use blake2::{Blake2s256, Digest};
use collections::BTreeMap;
use grid::*;
use receipts::*;
mod map;
use map::*;
use sails_rs::{
    gstd::{exec, msg},
    meta::{ProgramMeta, SailsMessageHeader, ServiceMeta},
    prelude::*,
};

pub struct Genesis {
    world: ([u8; 32], ActorId),
    birth: ActorId,
    seal: [u8; 16],
    state: cell::RefCell<Matrix>,
    developer: ActorId,
}
#[program]
impl Genesis {
    pub fn new(
        developer: ActorId,
        birth: ActorId,
        seal: [u8; 16],
        snapshot: Vec<u8>,
        network: [u8; 32],
    ) -> Self {
        assert_ne!(network, [0; 32]);
        assert_ne!(birth, ActorId::zero());
        assert_ne!(developer, ActorId::zero());
        let (seed, _) = exec::random(exec::program_id().into()).expect("genesis seed");
        Self {
            world: (network, exec::program_id()),
            state: cell::RefCell::new(if snapshot.is_empty() {
                Matrix::create(seed)
            } else {
                Matrix::from_dev_snapshot(&snapshot)
            }),
            developer,
            birth,
            seal,
        }
    }
    pub fn wilderness(&self) -> Wilderness<'_> {
        Wilderness(self)
    }
}
pub struct Wilderness<'a>(&'a Genesis);
fn pay(to: ActorId, value: u128) {
    if value > 0 {
        msg::send_bytes_with_gas(to, [], 0, value).expect("payment");
    }
}
fn split_identity_fee(world: &Genesis) {
    pay(world.developer, IDENTITY_FEE / 2);
    msg::send_bytes_with_gas(world.birth, world.seal, 5_000_000_000, IDENTITY_FEE / 2)
        .expect("seal identity fee");
}
fn schedule(method: &str, args: impl Encode, gas: u64, delay: u32) {
    let entry = Wilderness::METHODS
        .iter()
        .find(|m| m.name == method)
        .unwrap()
        .entry_id;
    let mut payload =
        SailsMessageHeader::v1(Genesis::SERVICES[0].1.interface_id(), entry, 0).to_bytes();
    args.encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, gas, 0, delay).expect("schedule");
}
#[service]
impl Wilderness<'_> {
    #[export]
    pub fn manifest(
        &self,
    ) -> (
        ([u8; 32], ActorId),
        u16,
        (u16, u32, u64, u16, u16),
        (u64, u64),
        (u16, u32),
    ) {
        (
            self.0.world,
            protocol::SCHEMA,
            (
                protocol::PLOT_METRES,
                SIDE,
                CAP,
                protocol::GRID_VERSION,
                protocol::TERRAIN_VERSION,
            ),
            (WOOD, ORE),
            (protocol::MODEL_VERSION, MODEL_COUNT),
        )
    }
    #[export]
    pub fn rules(&self) -> (u32, u128, u128, u128, u128, u32, u32, u32, u8, u8) {
        (
            RULE_VERSION,
            FEE,
            PRICE,
            IDENTITY_FEE,
            IDENTITY_FEE,
            PRIORITY,
            WINDOW,
            transfers::TTL,
            MAX_BATCH as u8,
            MAX_PLAYERS as u8,
        )
    }
    #[export]
    pub fn object_id(&self, kind: u8, id: u64) -> Option<([u8; 32], ActorId, u8, u64)> {
        self.0
            .state
            .borrow()
            .exists(kind, id)
            .then_some((self.0.world.0, self.0.world.1, kind, id))
    }
    #[export]
    pub fn controller(&self, token: u64) -> Option<(ActorId, u64)> {
        let s = self.0.state.borrow();
        s.people
            .serials
            .get(&token)
            .map(|wallet| (*wallet, s.people.version(token)))
    }
    #[export]
    pub fn can_act(
        &self,
        caller: ActorId,
        subject: (u8, u64),
        expected: (u64, u32),
        action: u8,
    ) -> bool {
        self.0
            .state
            .borrow()
            .authorized(caller, subject, expected, action, exec::block_height())
    }
    #[export]
    pub fn census(&self) -> (ActorId, u64, u64, u16) {
        let s = self.0.state.borrow();
        (
            self.0.birth,
            s.people.records.len() as u64,
            s.habitable,
            protocol::SCHEMA,
        )
    }
    #[export]
    pub fn birth_rules(&self) -> (u128, Vec<u64>) {
        (IDENTITY_FEE, self.0.state.borrow().people.origins.to_vec())
    }
    #[export]
    pub fn resident(
        &self,
        who: ActorId,
    ) -> Option<(u64, Id, u32, u64, MessageId, String, u32, u8)> {
        let s = self.0.state.borrow();
        s.people
            .records
            .get(&s.people.token(who))
            .map(|(_, r)| r.clone())
    }
    #[export]
    pub fn account(&self, serial: u64) -> Option<ActorId> {
        self.0.state.borrow().people.serials.get(&serial).copied()
    }
    #[export]
    pub fn owner_of(&self, token: u64) -> ActorId {
        self.0.state.borrow().people.holder(token)
    }
    #[export]
    pub fn balance_of(&self, who: ActorId) -> u64 {
        (self.0.state.borrow().people.token(who) != 0) as u64
    }
    #[export]
    pub fn token_of(&self, who: ActorId) -> u64 {
        self.0.state.borrow().people.token(who)
    }
    #[export]
    pub fn token_metadata(
        &self,
        token: u64,
    ) -> Option<(
        ActorId,
        ActorId,
        ActorId,
        (u64, Id, u32, u64, MessageId, String, u32, u8),
    )> {
        let s = self.0.state.borrow();
        let (signer, record) = s.people.records.get(&token)?;
        let (source, birth) = match s.people.legacy {
            Some((world, program, count)) if token <= count => (world, program),
            _ => (exec::program_id(), self.0.birth),
        };
        Some((*signer, source, birth, record.clone()))
    }
    #[export]
    pub fn handovers(
        &self,
        who: ActorId,
    ) -> (
        u64,
        bool,
        Option<(u64, ActorId, ActorId, u64, u32)>,
        Vec<(u64, ActorId, ActorId, u64, u32)>,
        u32,
    ) {
        let s = self.0.state.borrow();
        let p = &s.people;
        let now = exec::block_height();
        let h = &p.handovers;
        (
            h.history.len() as u64,
            p.minted.contains_key(&who),
            h.active(p.token(who), now),
            h.inbox(who, now),
            transfers::TTL,
        )
    }
    #[export]
    pub fn transfer_at(&self, index: u64) -> Option<(u64, ActorId, ActorId, u32, MessageId)> {
        self.0
            .state
            .borrow()
            .people
            .handovers
            .history
            .get(&index)
            .copied()
    }
    #[export]
    pub fn handover(
        &mut self,
        nonce: u128,
        action: u8,
        token: u64,
        target: ActorId,
        ticket: u64,
        expected: (u64, u32),
    ) -> CommandReply<bool> {
        let mut s = self.0.state.borrow_mut();
        let sender = msg::source();
        let now = exec::block_height();
        let value = msg::value();
        if nonce == 0 || !(7..=10).contains(&action) || s.receipts.contains_key(&(sender, nonce)) {
            return CommandReply::new(false).with_value(value);
        }
        if !s.authorized(sender, (protocol::RESIDENT, token), expected, action, now) {
            let round = s.round;
            s.receipts.insert(
                (sender, nonce),
                (action, 0, round, vec![], 0, value, RULE_VERSION),
            );
            return CommandReply::new(false).with_value(value);
        }
        // A late timer must never refund a replacement offer or strand its predecessor.
        if action == transfers::OFFER {
            if let Some(payer) = s.expire_offer(token, None, now) {
                pay(payer, IDENTITY_FEE);
            }
        }
        let outcome = s.handover_request(
            (sender, nonce),
            action,
            token,
            target,
            ticket,
            now,
            msg::id(),
            value,
        );
        match outcome {
            transfers::Result::Rejected => return CommandReply::new(false).with_value(value),
            transfers::Result::Held(number) => schedule(
                "ExpireOffer",
                (token, number),
                9_000_000_000,
                transfers::TTL,
            ),
            transfers::Result::Paid => split_identity_fee(self.0),
            transfers::Result::Refund(payer) => pay(payer, IDENTITY_FEE),
        }
        CommandReply::new(true)
    }
    #[export]
    pub fn handover_fee(&self) -> u128 {
        IDENTITY_FEE
    }
    // The delayed self-message and public fallback use the same idempotent path.
    #[export]
    pub fn expire_offer(&mut self, token: u64, ticket: u64) -> bool {
        let mut s = self.0.state.borrow_mut();
        if let Some(payer) = s.expire_offer(token, Some(ticket), exec::block_height()) {
            pay(payer, IDENTITY_FEE);
            return true;
        }
        false
    }
    #[export]
    pub fn enroll(
        &mut self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: Id,
        name: String,
        model: u32,
        gender: u8,
    ) -> bool {
        assert_eq!(msg::source(), self.0.birth);
        assert_eq!(msg::value(), IDENTITY_FEE);
        let enrolled = self.0.state.borrow_mut().enroll(
            who,
            nonce,
            (
                0,
                tile,
                exec::block_height(),
                exec::block_timestamp(),
                message,
                name,
                model,
                gender,
            ),
        );
        if enrolled {
            split_identity_fee(self.0);
        } else {
            pay(who, IDENTITY_FEE);
        }
        enrolled
    }
    #[export]
    pub fn config(&self) -> (u32, u64, Vec<Id>, u128, u128, u32, u32, u8, ActorId) {
        (
            SIDE,
            CAP,
            self.0.state.borrow().centers.clone(),
            FEE,
            PRICE,
            PRIORITY,
            WINDOW,
            MAX_BATCH as u8,
            self.0.developer,
        )
    }
    #[export]
    pub fn status(
        &self,
        who: ActorId,
    ) -> (
        u32,
        u32,
        u32,
        u64,
        u128,
        u64,
        Vec<Id>,
        Option<(u32, Vec<Id>, u128)>,
    ) {
        let s = self.0.state.borrow();
        (
            exec::block_height(),
            s.round,
            s.deadline,
            s.grid.revealed,
            s.burn,
            s.sales,
            s.pending
                .get(&s.people.token(who))
                .cloned()
                .unwrap_or_default(),
            s.last.get(&s.people.token(who)).cloned(),
        )
    }
    #[export]
    pub fn page(
        &self,
        start: Id,
    ) -> Vec<(
        Id,
        (ActorId, TokenId),
        (ActorId, TokenId),
        bool,
        i8,
        u32,
        u32,
        u32,
        u32,
        bool,
        [u32; 2],
        u8,
    )> {
        let s = self.0.state.borrow();
        s.plots
            .range(start..)
            .take(256)
            .map(|(&id, p)| {
                (
                    id,
                    (s.people.holder(p.discoverer), p.discoverer),
                    (s.people.holder(p.owner), p.owner),
                    p.sale,
                    p.elevation,
                    p.wood,
                    p.ore,
                    p.until,
                    p.round,
                    p.prepared,
                    p.initial,
                    neighbors(id).enumerate().fold(0u8, |mask, (bit, n)| {
                        mask | ((s.grid.active(n) as u8) << bit)
                    }),
                )
            })
            .collect()
    }
    #[export]
    pub fn inventory(&self, who: ActorId) -> (u64, u64, u64) {
        let s = self.0.state.borrow();
        let [wood, ore] = s
            .inventory
            .get(&s.people.token(who))
            .copied()
            .unwrap_or_default();
        (s.harvests, wood, ore)
    }
    #[export]
    pub fn territory(&self) -> (u32, u64, u32, u64) {
        let s = self.0.state.borrow();
        (s.grid.side, s.grid.count(), s.grid.seed, s.prepared)
    }
    #[export]
    pub fn supply(&self) -> Vec<(u64, u64, u64, u64, u64)> {
        let s = self.0.state.borrow();
        [
            (WOOD, s.wood, s.extracted[0], s.prepared * 2),
            (ORE, s.ore, s.extracted[1], s.prepared),
        ]
        .into_iter()
        .map(|(total, pool, mined, spent)| {
            (total, pool, total - pool - mined, mined - spent, spent)
        })
        .collect()
    }
    #[export]
    pub fn receipt(&self, who: ActorId, nonce: u128) -> Option<Receipt> {
        self.0.state.borrow().receipts.get(&(who, nonce)).cloned()
    }
    #[export]
    pub fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.0.state.borrow().evidence.get(&round).copied()
    }
    #[export]
    pub fn harvest(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        kind: u8,
        remaining: u32,
        n: u32,
        expected: (u64, u32),
    ) -> CommandReply<bool> {
        execute(
            self.0,
            nonce,
            token,
            expected,
            3,
            vec![id],
            0,
            |s, who, _| s.harvest(who, id, kind, remaining, n),
        )
    }
    #[export]
    pub fn prepare_land(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        expected: (u64, u32),
    ) -> CommandReply<bool> {
        execute(
            self.0,
            nonce,
            token,
            expected,
            4,
            vec![id],
            0,
            |s, who, _| s.prepare(who, id),
        )
    }
    #[export]
    pub fn register(
        &mut self,
        nonce: u128,
        token: u64,
        round: u32,
        ids: Vec<Id>,
        expected: (u64, u32),
    ) -> CommandReply<bool> {
        execute(
            self.0,
            nonce,
            token,
            expected,
            1,
            ids,
            FEE,
            |s, who, ids| {
                let now = exec::block_height();
                let accepted = s.accept(who, round, now, ids.to_vec());
                if accepted.len() != ids.len() {
                    return false;
                }
                if s.pending.is_empty() {
                    schedule("Settle", round, 22_000_000_000, WINDOW);
                    s.deadline = now + WINDOW;
                }
                s.pending.insert(who, accepted);
                s.registrations.insert(who, nonce);
                true
            },
        )
    }
    #[export]
    pub fn settle(&mut self, round: u32) {
        assert_eq!(msg::source(), exec::program_id());
        assert_eq!(msg::value(), 0);
        let mut s = self.0.state.borrow_mut();
        let now = exec::block_height();
        if s.round != round || s.deadline == 0 || now < s.deadline {
            return;
        }
        let mut subject = [0; 32];
        subject[..4].copy_from_slice(&round.to_le_bytes());
        let (seed, h) = exec::random(subject).expect("round seed");
        let (_, refunds) = s.settle(seed, h, now);
        for (who, value) in refunds {
            pay(s.people.serials[&who], value)
        }
    }
    #[export]
    pub fn expire(&mut self, nonce: u128, round: u32) -> CommandReply<bool> {
        execute(
            self.0,
            nonce,
            0,
            (0, RULE_VERSION),
            5,
            vec![],
            0,
            |s, _, _| {
                if s.round != round || s.deadline == 0 || exec::block_height() < s.deadline + WINDOW
                {
                    return false;
                }
                for (who, ids) in mem::take(&mut s.pending) {
                    pay(s.people.serials[&who], FEE * ids.len() as u128);
                    s.resolve(who, &ids, 0, true);
                    s.last.insert(who, (round, ids, 0));
                }
                s.round += 1;
                s.deadline = 0;
                true
            },
        )
    }
    #[export]
    pub fn buy(
        &mut self,
        nonce: u128,
        token: u64,
        ids: Vec<Id>,
        expected: (u64, u32),
    ) -> CommandReply<bool> {
        execute(
            self.0,
            nonce,
            token,
            expected,
            2,
            ids,
            PRICE,
            |s, who, ids| s.buy(who, ids, exec::block_height()),
        )
    }
}

fn execute(
    world: &Genesis,
    nonce: u128,
    token: u64,
    expected: (u64, u32),
    action: u8,
    ids: Vec<Id>,
    unit: u128,
    apply: impl FnOnce(&mut Matrix, TokenId, &[Id]) -> bool,
) -> CommandReply<bool> {
    let who = msg::source();
    let mut s = world.state.borrow_mut();
    let value = msg::value();
    let round = s.round;
    if nonce == 0
        || s.receipts.contains_key(&(who, nonce))
        || ids.len() > MAX_BATCH
        || (ids.is_empty() && action != 5)
    {
        return CommandReply::new(false).with_value(value);
    }
    let ok = value == unit * ids.len() as u128
        && (action == 5
            || s.authorized(
                who,
                (protocol::RESIDENT, token),
                expected,
                action,
                exec::block_height(),
            ))
        && apply(&mut s, token, &ids);
    if ok && action == 2 {
        pay(world.developer, value / 2);
    }
    let status = if !ok {
        0
    } else if action == 1 {
        1
    } else {
        2
    };
    let refund = if ok { 0 } else { value };
    s.receipts.insert(
        (who, nonce),
        (
            action,
            status,
            round,
            ids,
            if status == 2 { value } else { 0 },
            refund,
            RULE_VERSION,
        ),
    );
    CommandReply::new(ok).with_value(refund)
}
