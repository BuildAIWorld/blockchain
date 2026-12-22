use super::*;

pub struct WorldCatalog<'a>(pub(crate) &'a Genesis);
#[service]
impl WorldCatalog<'_> {
    #[export]
    pub fn catalog_info(&self) -> (([u8; 32], ActorId), u16, u32, u32) {
        (
            self.0.world,
            protocol::MODEL_VERSION,
            MODEL_COUNT,
            self.0.state.borrow().catalog.last,
        )
    }
    #[export]
    pub fn namespace(&self, category: u32) -> Option<(ActorId, u32, u32)> {
        self.0.state.borrow().catalog.namespace(category)
    }
    #[export]
    pub fn type_at(&self, category: u32, number: u32) -> Option<(u32, [u8; 32])> {
        self.0.state.borrow().catalog.current((category, number))
    }
    #[export]
    pub fn edition_of(
        &self,
        category: u32,
        number: u32,
        revision: u32,
    ) -> Option<([u8; 32], ActorId, u32, u32)> {
        self.0
            .state
            .borrow()
            .catalog
            .edition((category, number), revision)
    }
    #[export]
    pub fn birth_edition(&self, token: u64) -> Option<(u32, u32, [u8; 32])> {
        let s = self.0.state.borrow();
        let (_, record, rev) = s.people.records.get(&token)?;
        let model = record.6;
        s.catalog
            .edition((PERSON, model), *rev)
            .map(|row| (model, *rev, row.0))
    }
    #[export]
    pub fn authorize_publisher(
        &mut self,
        category: u32,
        expected: u32,
        publisher: ActorId,
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        let caller = msg::source();
        cfg!(feature = "rehearsal")
            && self.0.binding.active(scope)
            && s.lifecycle.phase(exec::block_height()) == 0
            && caller != ActorId::zero()
            && caller == s.lifecycle.governance
            && (publisher == ActorId::zero()
                || ![
                    caller,
                    s.lifecycle.emergency,
                    self.0.developer,
                    self.0.world.1,
                    self.0.birth,
                    self.0.binding.status().0,
                ]
                .contains(&publisher))
            && s.catalog.authorize(category, expected, publisher)
    }
    #[export]
    pub fn publish(
        &mut self,
        category: u32,
        grant: u32,
        number: u32,
        parent: Option<u32>,
        hash: [u8; 32],
        scope: (u32, u32),
    ) -> bool {
        require_zero_value();
        let mut s = self.0.state.borrow_mut();
        if !self.0.binding.active(scope) || s.lifecycle.phase(exec::block_height()) != 0 {
            return false;
        }
        if !cfg!(feature = "rehearsal") && category == 10 {
            return grant == 1
                && parent.is_none()
                && s.catalog
                    .bootstrap(msg::source(), number, hash, exec::block_height());
        }
        s.catalog.publish(
            msg::source(),
            grant,
            (category, number),
            parent,
            hash,
            exec::block_height(),
        )
    }
    #[export]
    pub fn enroll_edition(
        &mut self,
        who: ActorId,
        message: MessageId,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        quoted: u32,
        valid_before: u32,
        scope: (u32, u32),
        revision: u32,
        digest: [u8; 32],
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
            (revision, digest),
        )
    }
}
