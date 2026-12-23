use super::*;

// Keep this service in ABI order. Domain handlers share the bound Genesis instance.
#[service]
impl Wilderness<'_> {
    #[export]
    pub fn registration(&self) -> (ActorId, u32, u32, u32) {
        self.0.registration()
    }
    #[export]
    pub fn request_binding(&mut self) -> bool {
        self.0.request_binding()
    }
    #[export]
    pub fn grant(&mut self, partition: u32, generation: u32, start: u32) -> bool {
        self.0.grant(partition, generation, start)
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
        self.0.modules()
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
        self.0.lifecycle()
    }
    #[export]
    pub fn pause(&mut self, module: u8, blocks: u32, reason: String) -> bool {
        self.0.pause(module, blocks, reason)
    }
    #[export]
    pub fn announce(&mut self, next: ActorId, code: [u8; 32], proposal: [u8; 32]) -> bool {
        self.0.announce(next, code, proposal)
    }
    #[export]
    pub fn checkpoint(&self) -> Option<[u8; 32]> {
        self.0.checkpoint()
    }
    #[export]
    pub fn archive(&mut self, proposal: [u8; 32], digest: [u8; 32]) -> bool {
        self.0.archive(proposal, digest)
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
        self.0.protection(token)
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
        self.0
            .protect(nonce, action, token, expected, target, delay, ticket, scope)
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
        self.0.manifest()
    }
    #[export]
    pub fn rules(&self) -> (u32, u128, u128, u128, u128, u32, u32, u32, u8, u8) {
        self.0.rules()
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
        self.0.rule_version(id)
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
        self.0
            .schedule_rules(proposal, parent, start, prices, windows)
    }
    #[export]
    pub fn round_terms(&self) -> (u32, u32, Option<u32>) {
        self.0.round_terms()
    }
    #[export]
    pub fn offer_terms(&self, token: u64) -> Option<(u64, u32, u128)> {
        self.0.offer_terms(token)
    }
    #[export]
    pub fn order_terms(
        &self,
        who: ActorId,
        nonce: u128,
    ) -> Option<(u32, u32, u64, u128, Vec<u64>, u32, u32, ActorId, u8)> {
        self.0.order_terms(who, nonce)
    }
    #[export]
    pub fn object_id(&self, kind: u8, id: u64) -> Option<([u8; 32], ActorId, u8, u64)> {
        self.0.object_id(kind, id)
    }
    #[export]
    pub fn controller(&self, token: u64) -> Option<(ActorId, u64)> {
        self.0.controller(token)
    }
    #[export]
    pub fn can_act(
        &self,
        caller: ActorId,
        subject: (u8, u64),
        expected: (u64, u32),
        action: u8,
    ) -> bool {
        self.0.can_act(caller, subject, expected, action)
    }
    #[export]
    pub fn census(&self) -> (ActorId, u64, u64, u16) {
        self.0.census()
    }
    #[export]
    pub fn birth_rules(&self) -> (u128, Vec<u64>) {
        self.0.birth_rules()
    }
    #[export]
    pub fn resident(
        &self,
        who: ActorId,
    ) -> Option<(u64, Id, u32, u64, MessageId, String, u32, u8)> {
        self.0.resident(who)
    }
    #[export]
    pub fn account(&self, serial: u64) -> Option<ActorId> {
        self.0.account(serial)
    }
    #[export]
    pub fn owner_of(&self, token: u64) -> ActorId {
        self.0.owner_of(token)
    }
    #[export]
    pub fn balance_of(&self, who: ActorId) -> u64 {
        self.0.balance_of(who)
    }
    #[export]
    pub fn token_of(&self, who: ActorId) -> u64 {
        self.0.token_of(who)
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
        self.0.token_metadata(token)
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
        self.0.handovers(who)
    }
    #[export]
    pub fn transfer_at(&self, index: u64) -> Option<(u64, ActorId, ActorId, u32, MessageId)> {
        self.0.transfer_at(index)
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
        self.0.handover(
            nonce,
            action,
            token,
            target,
            ticket,
            expected,
            valid_before,
            scope,
        )
    }
    #[export]
    pub fn handover_fee(&self) -> u128 {
        self.0.handover_fee()
    }
    // The delayed self-message and public fallback use the same idempotent path.
    #[export]
    pub fn expire_offer(&mut self, token: u64, ticket: u64) -> bool {
        self.0.expire_offer(token, ticket)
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
        self.0.enroll(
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
        )
    }
    #[export]
    pub fn config(&self) -> (u32, u64, Vec<Id>, u128, u128, u32, u32, u8, ActorId) {
        self.0.config()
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
        self.0.status(who)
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
        self.0.page(start)
    }
    #[export]
    pub fn inventory(&self, who: ActorId) -> (u64, u64, u64) {
        self.0.inventory(who)
    }
    #[export]
    pub fn territory(&self) -> (u32, u64, u32, u64) {
        self.0.territory()
    }
    #[export]
    pub fn money(&self) -> (u128, u128, u128, u128, u128, u128, u128) {
        self.0.money()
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
        self.0.order(who, nonce)
    }
    #[export]
    pub fn retry_payment(&mut self, who: ActorId, nonce: u128, index: u8) -> bool {
        self.0.retry_payment(who, nonce, index)
    }
    #[export]
    pub fn supply(&self) -> Vec<(u8, u64, u64, u64, u64, u64, u64, u64)> {
        self.0.supply()
    }
    #[export]
    pub fn resources(&self) -> Vec<(u8, String, u8, String, u64, bool)> {
        self.0.resources()
    }
    #[export]
    pub fn title(&self, id: Id) -> Option<(i8, u8, u64, u64, u64, u8, u64, u64, u64)> {
        self.0.title(id)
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
        self.0.estate_order(id)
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
        self.0.rehearse_zone(id, revision, country, user, limits)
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
        self.0
            .rehearse_estate(nonce, token, id, revision, op, arg, expected)
    }
    #[export]
    pub fn receipt(&self, who: ActorId, nonce: u128) -> Option<Receipt> {
        self.0.receipt(who, nonce)
    }
    #[export]
    pub fn evidence(&self, round: u32) -> Option<([u8; 32], u32)> {
        self.0.evidence(round)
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
        self.0.harvest(
            nonce, token, id, kind, remaining, n, revision, expected, scope,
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
        self.0
            .prepare_land(nonce, token, id, revision, expected, scope)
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
        self.0
            .register(nonce, token, round, ids, expected, valid_before, scope)
    }
    #[export]
    pub fn settle(&mut self, round: u32) {
        self.0.settle(round);
    }
    #[export]
    pub fn expire(&mut self, nonce: u128, round: u32) -> CommandReply<bool> {
        self.0.expire(nonce, round)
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
        self.0.buy(
            nonce,
            token,
            ids,
            expected,
            valid_before,
            priority_mask,
            scope,
        )
    }
}
