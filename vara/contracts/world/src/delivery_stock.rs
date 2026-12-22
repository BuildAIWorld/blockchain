use crate::*;
const ACCEPT: [u8; 16] = 0x474d01100c78a0b4032240f700000000u128.to_be_bytes();
impl Geography {
    pub fn forward(&self, b: &Binding, ids: &[Id]) -> bool {
        if !b.active() || ids.is_empty() || ids.len() > ROUND_REQUESTS {
            return false;
        }
        let mut rows = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(p) = self.plots.get(id) else {
                return false;
            };
            rows.push((
                *id,
                p.discoverer,
                p.sale,
                p.elevation,
                p.until,
                p.round,
                p.initial,
            ));
        }
        let mut data = ACCEPT.to_vec();
        rows.encode_to(&mut data);
        msg::send_bytes_with_gas(b.manifest.peers[manifest::LAND], data, 17_000_000_000, 0).is_ok()
    }
}
pub struct Distribution<'a>(pub &'a World);
#[service]
impl Distribution<'_> {
    #[export]
    pub fn deliver(&mut self, ids: Vec<Id>) -> bool {
        require_zero_value();
        self.0.state.borrow().forward(&self.0.binding, &ids)
    }
}
