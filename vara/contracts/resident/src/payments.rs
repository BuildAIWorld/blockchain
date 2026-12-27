use crate::*;
impl State {
    pub fn account_value(
        &mut self,
        key: Key,
        source: MessageId,
        value: u128,
        project: ActorId,
        quoted: u32,
        valid_before: u32,
        token: TokenId,
        mask: u8,
    ) {
        if value == 0 {
            return;
        }
        let now = exec::block_height();
        let r = self.rules.at(now);
        let receipt = &self.receipts[&key];
        let (unit, ready, end) = match (receipt.0, receipt.1) {
            (6, 2) => (r.birth, now, now),
            (7, 1) => (r.transfer, self.people.handovers.ready[&token], now + r.ttl),
            _ => (0, 0, 0),
        };
        self.funds.open(key, source, now, value);
        self.funds.orders.get_mut(&key).unwrap().terms = (
            quoted,
            valid_before,
            token,
            unit,
            receipt.3.clone(),
            ready,
            end,
            project,
            vec![mask],
        );
        if self.receipts[&key].1 != 1 {
            self.disburse(key);
        }
    }
}
fn header(method: &str) -> [u8; 16] {
    let entry = Residents::METHODS
        .iter()
        .find(|m| m.name == method)
        .unwrap()
        .entry_id;
    SailsMessageHeader::v1(Resident::SERVICES[1].1.interface_id(), entry, 0)
        .to_bytes()
        .try_into()
        .expect("header")
}
pub(crate) fn schedule(method: &str, args: impl Encode, gas: u64, delay: u32) {
    let mut payload = header(method).to_vec();
    args.encode_to(&mut payload);
    msg::send_bytes_with_gas_delayed(exec::program_id(), payload, gas, 0, delay).expect("schedule");
}
