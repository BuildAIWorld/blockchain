#![cfg_attr(target_arch = "wasm32", no_std)]
mod assets;
mod atlas;
pub use atlas::WorldAtlas;
mod trade;
pub use trade::Trade;
mod catalog;
mod identity;
pub use catalog::WorldCatalog;
pub use identity::ResidentIdentity;
#[path = "../../binding.rs"]
mod binding;
mod development;
mod exploration;
mod funds;
mod grid;
#[path = "../../identity_fee.rs"]
mod identity_fee;
use identity_fee::{IDENTITY_FEE, MODEL_COUNT, RULE_VERSION};
mod frontier;
mod lifecycle;
mod mobility;
#[cfg(all(test, not(feature = "rehearsal")))]
mod travel_tests;
pub use frontier::WorldExploration;
pub use mobility::WorldMobility;
mod protocol;
mod receipts;
mod residents;
mod rules;
mod security;
mod transfers;
type TokenId = u64;
#[cfg(test)]
mod asset_tests;
mod climate;
mod resources;
#[cfg(test)]
mod safety_tests;
#[path = "../../solar.rs"]
mod solar;
mod terrain;
pub use climate::WorldClimate;
#[cfg(test)]
mod tests;
pub use terrain::WorldSurface;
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
    origin: (u32, [u8; 32], u32),
    binding: binding::Binding,
    world: ([u8; 32], ActorId),
    codes: [[u8; 32]; 2],
    birth: ActorId,
    state: cell::RefCell<Matrix>,
    developer: ActorId,
}
// Sails derives its dispatch table before method-level cfg is evaluated.
// Select the service list before the attribute expands. The first five
// routes stay identical in the smaller v20 rehearsal builds.
macro_rules! genesis_program {
    ($version:literal $(, $climate:ident)? $(; $social:ident)?) => {
        const DEPLOYMENT: u16 = $version;
        #[program]
        impl Genesis {
            pub fn new(
                developer: ActorId,
                birth: ActorId,
                network: [u8; 32],
                codes: [[u8; 32]; 2],
                authorities: (ActorId, ActorId),
                root: ActorId,
                attest: [u8; 16],
            ) -> Self {
                assert!(network != [0; 32]);
                assert!(birth != ActorId::zero());
                assert!(developer != ActorId::zero());
                let (seed, source) = exec::random(exec::program_id().into()).expect("genesis seed");
                assert!(codes.iter().all(|code| *code != [0; 32]) && codes[0] != codes[1]);
                let (emergency, governance) = authorities;
                if !cfg!(feature = "rehearsal") {
                    assert!(authorities == Default::default());
                }
                for role in [emergency, governance] {
                    assert!(![developer, birth, exec::program_id()].contains(&role));
                }
                assert!(emergency == ActorId::zero() || emergency != governance);
                let mut state = Matrix::create(seed);
                if !cfg!(feature = "rehearsal") {
                    // Only the pinned registry can relay precommitted editions.
                    assert!(state.catalog.authorize(10, 0, root));
                }
                state.lifecycle.emergency = emergency;
                state.lifecycle.governance = governance;
                Self {
                    origin:(exec::block_height(),seed,source),
                    binding: binding::Binding::new(root, attest),
                    world: (network, exec::program_id()),
                    codes,
                    state: cell::RefCell::new(state),
                    developer,
                    birth,
                }
            }
            pub fn wilderness(&self) -> Wilderness<'_> {
                Wilderness(self)
            }
            pub fn world_catalog(&self) -> WorldCatalog<'_> {
                WorldCatalog(self)
            }
            pub fn resident_identity(&self) -> ResidentIdentity<'_> {
                ResidentIdentity(self)
            }
            pub fn world_surface(&self) -> WorldSurface<'_> {
                WorldSurface(self)
            }
            pub fn trade(&self) -> Trade<'_> {
                Trade(self)
            }
            $(
                pub fn world_climate(&self) -> $climate<'_> {
                    $climate(self)
                }
                pub fn world_mobility(&self) -> WorldMobility<'_> {
                    WorldMobility(self)
                }
                pub fn world_exploration(&self) -> WorldExploration<'_> {
                    WorldExploration(self)
                }
                pub fn world_atlas(&self) -> WorldAtlas<'_> { WorldAtlas(self) }
            )? $(pub fn neighborhood(&self) -> $social<'_> { $social(self) })?
        }
    };
}
#[cfg(feature = "rehearsal")]
genesis_program! { 20 }
#[cfg(not(any(feature = "rehearsal", feature = "social")))]
genesis_program! { 23, WorldClimate }
pub struct Wilderness<'a>(&'a Genesis);
// Keep all non-payable routes behind the same check, including stale scopes.
#[inline(never)]
fn require_zero_value() {
    assert!(msg::value() == 0);
}
fn pay(to: ActorId, value: u128) {
    if value > 0 {
        msg::send_bytes_with_gas(to, [], 0, value).expect("payment");
    }
}
fn header(method: &str) -> [u8; 16] {
    let entry = Wilderness::METHODS
        .iter()
        .find(|m| m.name == method)
        .unwrap()
        .entry_id;
    SailsMessageHeader::v1(Genesis::SERVICES[0].1.interface_id(), entry, 0)
        .to_bytes()
        .try_into()
        .expect("header")
}
fn schedule(method: &str, args: impl Encode, gas: u64, delay: u32) {
    let mut payload = header(method).to_vec();
    args.encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, gas, 0, delay).expect("schedule");
}
#[service]
impl Wilderness<'_> {
    #[export]
    pub fn registration(&self) -> (ActorId, u32, u32, u32) {
        self.0.binding.status()
    }
    #[export]
    pub fn request_binding(&mut self) -> bool {
        let s = self.0.state.borrow();
        self.0.binding.attest((
            self.0.world.0,
            self.0.birth,
            self.0.codes,
            self.0.developer,
            (s.lifecycle.emergency, s.lifecycle.governance),
            header("Enroll"),
            header("Grant"),
        ))
    }
    #[export]
    pub fn grant(&mut self, partition: u32, generation: u32, start: u32) -> bool {
        require_zero_value();
        self.0.binding.accept(
            msg::source(),
            (partition, generation),
            start,
            exec::block_height(),
        )
    }
    #[export]
    pub fn modules(
        &self,
    ) -> Vec<(
        u8,
        ActorId,
        [u8; 32],
        u16,
        u16,
        u8,
        u32,
        Option<ActorId>,
        Option<ActorId>,
    )> {
        let s = self.0.state.borrow();
        let next = s
            .lifecycle
            .archive
            .and_then(|_| s.lifecycle.notice.map(|n| n.0));
        vec![
            (
                1,
                self.0.world.1,
                self.0.codes[0],
                DEPLOYMENT,
                protocol::SCHEMA,
                1,
                self.0.binding.status().3,
                None,
                next,
            ),
            (
                2,
                self.0.birth,
                self.0.codes[1],
                DEPLOYMENT,
                4,
                2,
                self.0.binding.status().3,
                None,
                None,
            ),
        ]
    }
    #[export]
    pub fn lifecycle(
        &self,
    ) -> (
        u8,
        u32,
        ActorId,
        ActorId,
        Vec<(u8, u32, u32, String)>,
        Option<(ActorId, [u8; 32], [u8; 32], u32, u32, u32)>,
        Option<(u32, [u8; 32])>,
    ) {
        let s = self.0.state.borrow();
        let life = &s.lifecycle;
        let now = exec::block_height();
        (
            life.phase(now),
            now,
            life.emergency,
            life.governance,
            life.pauses
                .iter()
                .map(|(&k, (a, b, text))| (k, *a, *b, text.clone()))
                .collect(),
            life.notice,
            life.archive,
        )
    }
    #[export]
    pub fn pause(&mut self, module: u8, blocks: u32, reason: String) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        self.0.state.borrow_mut().lifecycle.pause(
            msg::source(),
            exec::block_height(),
            module,
            blocks,
            reason,
        )
    }
    #[export]
    pub fn announce(&mut self, next: ActorId, code: [u8; 32], proposal: [u8; 32]) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        let now = exec::block_height();
        ![self.0.world.1, self.0.birth, self.0.developer].contains(&next)
            && s.rules.pending(now).is_none()
            && s.lifecycle
                .announce(msg::source(), now, next, code, proposal)
    }
    #[export]
    pub fn checkpoint(&self) -> Option<[u8; 32]> {
        // Ordinary worlds have no governance and cannot enter the draining phase.
        if !cfg!(feature = "rehearsal") {
            return None;
        }
        let s = self.0.state.borrow();
        if let Some((_, hash)) = s.lifecycle.archive {
            return Some(hash);
        }
        if s.lifecycle.phase(exec::block_height()) != 2 {
            return None;
        }
        s.checkpoint(self.0.world)
    }
    #[export]
    pub fn archive(&mut self, proposal: [u8; 32], digest: [u8; 32]) -> bool {
        require_zero_value();
        if !cfg!(feature = "rehearsal") {
            return false;
        }
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        self.0.state.borrow_mut().archive(
            msg::source(),
            self.0.world,
            exec::block_height(),
            proposal,
            digest,
        )
    }
    #[export]
    pub fn protection(
        &self,
        token: u64,
    ) -> (
        u64,
        Option<(ActorId, u32)>,
        Option<(ActorId, u32, u32, u32)>,
        Option<u32>,
    ) {
        let s = self.0.state.borrow();
        let sec = &s.security;
        (
            sec.revision(token),
            sec.guards.get(&token).copied(),
            sec.changes.get(&token).copied(),
            s.people
                .handovers
                .active(token, exec::block_height())
                .map(|_| s.people.handovers.ready[&token]),
        )
    }
    #[export]
    pub fn protect(
        &mut self,
        nonce: u128,
        action: u8,
        token: u64,
        expected: (u64, u64),
        target: ActorId,
        delay: u32,
        ticket: u64,
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        if !self.0.binding.active(scope) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        let key = (msg::source(), nonce);
        if nonce == 0
            || s.receipts.contains_key(&key)
            || !(security::PROPOSE..=security::CLEANUP).contains(&action)
        {
            return false;
        }
        let deposit = s.people.handovers.deposit(token);
        let result = s.guard_action(
            key.0,
            action,
            token,
            expected,
            target,
            delay,
            ticket,
            exec::block_height(),
        );
        if let Some(payer) = result {
            if payer != ActorId::zero() {
                s.disburse(deposit.expect("veto deposit"));
            }
        } else if s.lifecycle.phase(exec::block_height()) >= 2 {
            return false;
        }
        let r = s.rules.at(exec::block_height());
        let round = s.round;
        s.receipts.insert(
            key,
            (
                action,
                if result.is_some() { 2 } else { 0 },
                round,
                vec![],
                0,
                0,
                r.id,
            ),
        );
        result.is_some()
    }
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
        let r = self.0.state.borrow().rules.at(exec::block_height());
        (
            r.id,
            r.explore,
            r.buy,
            r.birth,
            r.transfer,
            r.priority,
            r.window,
            r.ttl,
            MAX_BATCH as u8,
            MAX_PLAYERS as u8,
        )
    }
    #[export]
    pub fn rule_version(
        &self,
        id: u32,
    ) -> Option<(
        u32,
        [u8; 32],
        [u8; 32],
        (u128, u128, u128, u128),
        (u32, u32, u32),
    )> {
        self.0
            .state
            .borrow()
            .rules
            .get(id)
            .map(|r| (r.start, r.proposal, r.digest, r.prices(), r.windows()))
    }
    #[export]
    pub fn schedule_rules(
        &mut self,
        proposal: [u8; 32],
        parent: u32,
        start: u32,
        prices: (u128, u128, u128, u128),
        windows: (u32, u32, u32),
    ) -> bool {
        require_zero_value();
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        cfg!(feature = "rehearsal")
            && self.0.state.borrow_mut().schedule_rules(
                self.0.world,
                msg::source(),
                exec::block_height(),
                proposal,
                parent,
                start,
                prices,
                windows,
            )
    }
    #[export]
    pub fn round_terms(&self) -> (u32, u32, Option<u32>) {
        let s = self.0.state.borrow();
        let now = exec::block_height();
        let r = if s.deadline == 0 {
            s.rules.at(now)
        } else {
            s.round_rules()
        };
        (r.id, r.window, s.rules.pending(now))
    }
    #[export]
    pub fn offer_terms(&self, token: u64) -> Option<(u64, u32, u128)> {
        let s = self.0.state.borrow();
        let h = &s.people.handovers;
        let ticket = h.active(token, exec::block_height())?.3;
        let version = s.receipts.get(&h.deposit(token)?)?.6;
        Some((ticket, version, s.rules.get(version)?.transfer))
    }
    #[export]
    pub fn order_terms(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(u32, u32, u64, u128, Vec<u64>, u32, u32, ActorId, u8)> {
        self.0
            .state
            .borrow()
            .funds
            .orders
            .get(&(who, nonce))
            .map(|o| o.terms.clone())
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
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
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
        let s = self.0.state.borrow();
        (
            s.rules.at(exec::block_height()).birth,
            s.people.origins.to_vec(),
        )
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
            .map(|(_, r, _)| r.clone())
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
        let (signer, record, _) = s.people.records.get(&token)?;
        let (source, birth) = (self.0.world.1, self.0.birth);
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
            h.history.len(),
            p.minted.contains_key(&who),
            h.active(p.token(who), now),
            h.inbox(who, now),
            s.rules.at(now).ttl,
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
            .get(index)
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
        valid_before: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.0.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        let mut s = self.0.state.borrow_mut();
        let sender = msg::source();
        let now = exec::block_height();
        let value = msg::value();
        if s.lifecycle.phase(now) >= 2 && !s.lifecycle.permits(action, now)
            || nonce == 0
            || !(7..=10).contains(&action)
            || s.receipts.contains_key(&(sender, nonce))
        {
            return CommandReply::new(false).with_value(value);
        }
        if now >= valid_before
            || !s.authorized(sender, (protocol::RESIDENT, token), expected, action, now)
        {
            if s.lifecycle.phase(now) >= 2 {
                return CommandReply::new(false).with_value(value);
            }
            let r = s.rules.at(exec::block_height());
            let round = s.round;
            s.receipts
                .insert((sender, nonce), (action, 0, round, vec![], 0, value, r.id));
            s.account_value(
                (sender, nonce),
                msg::id(),
                value,
                self.0.developer,
                expected.1,
                valid_before,
                token,
                0,
            );
            return CommandReply::new(false);
        }
        let deposit = s.people.handovers.deposit(token);
        // A late timer must never refund a replacement offer or strand its predecessor.
        if action == transfers::OFFER {
            if s.expire_offer(token, None, now).is_some() {
                s.disburse(deposit.expect("expired deposit"));
            }
        }
        // During draining even a rejected exit must leave the checkpoint stable.
        if s.lifecycle.phase(now) == 2
            && (value != 0
                || !s
                    .people
                    .handovers
                    .active(token, now)
                    .is_some_and(|o| o.2 == target && o.3 == ticket))
        {
            return CommandReply::new(false).with_value(value);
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
        s.account_value(
            (sender, nonce),
            msg::id(),
            value,
            self.0.developer,
            expected.1,
            valid_before,
            token,
            0,
        );
        match outcome {
            transfers::Result::Rejected => return CommandReply::new(false),
            transfers::Result::Held(number) => schedule(
                "ExpireOffer",
                (token, number),
                9_000_000_000,
                s.rules.at(now).ttl,
            ),
            transfers::Result::Paid | transfers::Result::Refund(_) => {
                s.disburse(deposit.expect("handover deposit"))
            }
        }
        CommandReply::new(true)
    }
    #[export]
    pub fn handover_fee(&self) -> u128 {
        self.0
            .state
            .borrow()
            .rules
            .at(exec::block_height())
            .transfer
    }
    // The delayed self-message and public fallback use the same idempotent path.
    #[export]
    pub fn expire_offer(&mut self, token: u64, ticket: u64) -> bool {
        require_zero_value();
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        let deposit = s.people.handovers.deposit(token);
        if s.expire_offer(token, Some(ticket), exec::block_height())
            .is_some()
        {
            s.disburse(deposit.expect("expired deposit"));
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
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
    ) -> bool {
        self.0.register_birth(
            who,
            message,
            nonce,
            tile,
            name,
            model,
            gender,
            quoted,
            valid_before,
            scope,
            (0, catalog::original(model).unwrap_or_default()),
        )
    }
    #[export]
    pub fn config(&self) -> (u32, u64, Vec<Id>, u128, u128, u32, u32, u8, ActorId) {
        let r = self.0.state.borrow().rules.at(exec::block_height());
        (
            SIDE,
            CAP,
            self.0.state.borrow().centers.clone(),
            r.explore,
            r.buy,
            r.priority,
            r.window,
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
    pub fn money(&self) -> (u128, u128, u128, u128, u128, u128, u128) {
        let s = self.0.state.borrow();
        let f = &s.funds;
        (
            f.received, f.pending, f.due, f.sent, f.refunded, f.locked, 0,
        )
    }
    #[export]
    pub fn order(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(
        MessageId,
        u32,
        u128,
        Option<(MessageId, u32)>,
        u128,
        Vec<(u8, ActorId, u128, u32, Option<(MessageId, u32)>)>,
    )> {
        let s = self.0.state.borrow();
        let o = s.funds.orders.get(&(who, nonce))?;
        Some((
            o.source,
            o.opened,
            o.attached,
            o.closed,
            o.locked,
            o.payments
                .iter()
                .map(|p| (p.purpose, p.recipient, p.value, p.attempts, p.message))
                .collect(),
        ))
    }
    #[export]
    pub fn retry_payment(&mut self, who: ActorId, nonce: u128, index: u8) -> bool {
        require_zero_value();
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        s.lifecycle.archive.is_none()
            && s.funds
                .attempt((who, nonce), index, exec::block_height(), funds::dispatch)
    }
    #[export]
    pub fn supply(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        self.0.state.borrow().supply_rows()
    }
    #[export]
    pub fn resources(&self) -> Vec<(u8, String, u8, String, u64, bool)> {
        vec![
            (0, "wood".into(), 1, "unit".into(), WOOD, false),
            (1, "ore".into(), 1, "unit".into(), ORE, false),
        ]
    }
    #[export]
    pub fn title(&self, id: Id) -> Option<(i8, u8, u64, u64, u64, u8, u64, u64, u64)> {
        let s = self.0.state.borrow();
        let p = s.plots.get(&id)?;
        let r = &p.rights;
        let usage = if r.fixture != 0 {
            4
        } else if p.prepared {
            3
        } else if p.owner != 0 {
            2
        } else if p.sale {
            1
        } else {
            0
        };
        Some((
            p.elevation,
            usage,
            p.owner,
            r.jurisdiction,
            r.user,
            r.restrictions,
            r.revision,
            r.fixture,
            r.order,
        ))
    }
    #[export]
    pub fn estate_order(
        &self,
        id: u64,
    ) -> Option<(
        Id,
        u64,
        u64,
        u32,
        u64,
        u64,
        u64,
        [u64; 2],
        (u16, u16),
        u8,
        [u64; 2],
        bool,
    )> {
        let s = self.0.state.borrow();
        let j = s.assets.jobs.get(&id)?;
        Some((
            j.plot,
            j.owner,
            j.version,
            j.until,
            j.buyer,
            j.buyer_epoch,
            j.kind,
            j.input,
            (j.rate, j.rule),
            j.outcome,
            j.recovered,
            j.demolished,
        ))
    }
    // The following two endpoints are inert in ordinary builds. The rehearsal
    // tests title delivery without creating a live untaxed sale or free building.
    #[export]
    pub fn rehearse_zone(
        &mut self,
        id: Id,
        revision: u64,
        country: u64,
        user: u64,
        limits: u8,
    ) -> bool {
        require_zero_value();
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        cfg!(feature = "rehearsal")
            && !cfg!(feature = "workshop")
            && msg::source() != ActorId::zero()
            && s.lifecycle.governance == msg::source()
            && s.lifecycle.permits(2, exec::block_height())
            && s.zone(id, revision, country, user, limits)
    }
    #[export]
    pub fn rehearse_estate(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        revision: u64,
        op: u8,
        arg: u64,
        expected: (u64, u32),
    ) -> bool {
        require_zero_value();
        if !self.0.binding.active(binding::SCOPE) {
            return false;
        }
        let mut s = self.0.state.borrow_mut();
        let now = exec::block_height();
        let key = (msg::source(), nonce);
        if !cfg!(feature = "rehearsal")
            || cfg!(feature = "workshop")
            || nonce == 0
            || s.receipts.contains_key(&key)
            || s.lifecycle.archive.is_some()
            || !(assets::BUILD..=assets::EXPIRE).contains(&op)
        {
            return false;
        }
        let allowed = match op {
            assets::EXPIRE => true,
            assets::CANCEL => {
                s.people.token(key.0) == token
                    && expected == (s.people.version(token), s.rules.at(now).id)
            }
            _ => s.authorized(
                key.0,
                (protocol::RESIDENT, token),
                expected,
                if matches!(op, assets::LIST | assets::TAKE) {
                    2
                } else {
                    4
                },
                now,
            ),
        };
        let ok = allowed && s.estate(token, id, revision, op, arg, now);
        if ok || s.lifecycle.phase(now) < 2 {
            let r = s.rules.at(exec::block_height());
            let round = s.round;
            s.receipts.insert(
                key,
                (op, if ok { 2 } else { 0 }, round, vec![id], 0, 0, r.id),
            );
        }
        ok
    }
    #[export]
    pub fn receipt(&self, who: ActorId, nonce: u128) -> Option<Receipt> {
        self.0.state.borrow().receipts.get(&(who, nonce)).cloned()
    }
    #[export]
    pub fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.0.state.borrow().draw(round)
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
        revision: u64,
        expected: (u64, u32),
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.0.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self.0,
            nonce,
            token,
            expected,
            3,
            vec![id],
            (u32::MAX, 0),
            |s, who, _| {
                s.plots
                    .get(&id)
                    .is_some_and(|p| p.rights.revision == revision)
                    && s.harvest(who, id, kind, remaining, n)
            },
        )
    }
    #[export]
    pub fn prepare_land(
        &mut self,
        nonce: u128,
        token: u64,
        id: Id,
        revision: u64,
        expected: (u64, u32),
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.0.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self.0,
            nonce,
            token,
            expected,
            4,
            vec![id],
            (u32::MAX, 0),
            |s, who, _| {
                s.plots
                    .get(&id)
                    .is_some_and(|p| p.rights.revision == revision)
                    && s.prepare(who, id)
            },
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
        valid_before: u32,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        // The v13 form has no signed origin or position revision.
        if DEPLOYMENT >= 23 || !self.0.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self.0,
            nonce,
            token,
            expected,
            1,
            ids,
            (valid_before, 0),
            |s, who, ids| {
                let now = exec::block_height();
                let accepted = s.accept(who, round, now, ids.to_vec());
                if accepted.len() != ids.len() {
                    return false;
                }
                if s.pending.is_empty() {
                    if !s.open_round(now) {
                        return false;
                    }
                    schedule("Settle", round, 22_000_000_000, s.round_rules().window);
                } else if s.round_version != s.rules.at(now).id {
                    return false;
                }
                s.pending.insert(who, accepted);
                s.registrations.insert(who, nonce);
                true
            },
        )
    }
    #[export]
    pub fn settle(&mut self, round: u32) {
        assert!(msg::source() == exec::program_id());
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let now = exec::block_height();
        if s.round != round
            || s.deadline == 0
            || now < s.deadline
            || now >= s.deadline + s.round_rules().window
        {
            return;
        }
        // DEV native draw, version 1. No second draw or fallback on
        // failure. The runtime's source height is NOT the Gear deadline.
        let subject = Blake2s256::digest(
            (
                b"MAW/survey/v1",
                self.0.world,
                round,
                s.deadline,
                s.round_version,
            )
                .encode(),
        );
        let Ok((seed, h)) = exec::random(subject.into()) else {
            return;
        };
        if seed == [0; 32] {
            return;
        }
        let keys: Vec<_> = s
            .registrations
            .iter()
            .map(|(id, n)| (s.people.serials[id], *n))
            .collect();
        s.settle(seed, h, now);
        for key in keys {
            s.disburse(key);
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
            (u32::MAX, 0),
            |s, _, _| {
                let Some(keys) = s.expire_round(round, exec::block_height()) else {
                    return false;
                };
                for key in keys {
                    s.disburse(key);
                }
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
        valid_before: u32,
        priority_mask: u8,
        scope: (u32, u32),
    ) -> CommandReply<bool> {
        if !self.0.binding.active(scope) {
            return CommandReply::new(false).with_value(msg::value());
        }
        execute(
            self.0,
            nonce,
            token,
            expected,
            2,
            ids,
            (valid_before, priority_mask),
            |s, who, ids| {
                s.sale_mask(ids, exec::block_height()) == priority_mask
                    && s.buy(who, ids, exec::block_height())
            },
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
    (valid_before, mask): (u32, u8),
    apply: impl FnOnce(&mut Matrix, TokenId, &[Id]) -> bool,
) -> CommandReply<bool> {
    let who = msg::source();
    let mut s = world.state.borrow_mut();
    let value = msg::value();
    let r = s.rules.at(exec::block_height());
    let round = s.round;
    if !world.binding.active(binding::SCOPE)
        || (s.lifecycle.phase(exec::block_height()) >= 2
            && !s.lifecycle.permits(action, exec::block_height()))
        || nonce == 0
        || s.receipts.contains_key(&(who, nonce))
        || ids.len() > MAX_BATCH
        || (ids.is_empty() && action != 5)
    {
        return CommandReply::new(false).with_value(value);
    }
    let unit = match action {
        1 => r.explore,
        2 => r.buy,
        _ => 0,
    };
    let ok = (unit == 0 || exec::block_height() < valid_before)
        && value == unit * ids.len() as u128
        && (action == 5
            || s.authorized(
                who,
                (protocol::RESIDENT, token),
                expected,
                action,
                exec::block_height(),
            ))
        && apply(&mut s, token, &ids);
    if !ok && s.lifecycle.phase(exec::block_height()) >= 2 {
        return CommandReply::new(false).with_value(value);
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
            r.id,
        ),
    );
    s.account_value(
        (who, nonce),
        msg::id(),
        value,
        world.developer,
        expected.1,
        valid_before,
        token,
        mask,
    );
    CommandReply::new(ok)
}

impl Genesis {
    fn register_birth(
        &self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: Id,
        name: String,
        model: u32,
        gender: u8,
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
        edition: (u32, [u8; 32]),
    ) -> bool {
        if !self.binding.active(scope) {
            assert!(msg::source() == self.birth);
            pay(who, msg::value());
            return false;
        }
        assert!(msg::source() == self.birth);
        let value = msg::value();
        let now = exec::block_height();
        let mut s = self.state.borrow_mut();
        if nonce == 0 || s.receipts.contains_key(&(who, nonce)) || s.lifecycle.phase(now) >= 2 {
            pay(who, value);
            return false;
        }
        let rules = s.rules.at(now);
        if s.catalog.current((catalog::PERSON, model)) != Some(edition)
            || !s.lifecycle.permits(6, now)
            || now >= valid_before
            || quoted != rules.id
            || value != rules.birth
        {
            let round = s.round;
            s.receipts
                .insert((who, nonce), (6, 0, round, vec![tile], 0, value, rules.id));
            s.account_value(
                (who, nonce),
                message,
                value,
                self.developer,
                quoted,
                valid_before,
                0,
                0,
            );
            return false;
        }
        let enrolled = s.enroll(
            who,
            nonce,
            (
                0,
                tile,
                now,
                // Archive the chain date of this acceptance for display only.
                exec::block_timestamp(),
                message,
                name,
                model,
                gender,
            ),
        );
        s.account_value(
            (who, nonce),
            message,
            value,
            self.developer,
            quoted,
            valid_before,
            0,
            0,
        );
        enrolled
    }
}

#[cfg(feature = "social")]
mod social;
#[cfg(feature = "social")]
pub use social::Neighborhood;
#[cfg(all(feature = "social", not(feature = "rehearsal")))]
genesis_program! { 23, WorldClimate; Neighborhood }
