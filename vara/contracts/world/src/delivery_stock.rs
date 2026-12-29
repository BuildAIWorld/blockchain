use crate::*;
const ACCEPT: [u8; 16] = 0x474d011011af99fef517cf7000000000u128.to_be_bytes();
impl Geography {
    pub fn forward(&self, b: &Binding, ids: &[CoordinateKey]) -> bool {
        if !b.active() || ids.is_empty() || ids.len() > DELIVERY_ROWS {
            return false;
        }
        let mut rows = Vec::with_capacity(ids.len());
        for id in ids {
            let Some(p) = self.plots.get(id) else {
                return false;
            };
            rows.push((*id, p.discoverer, p.elevation, p.until, p.round, p.initial));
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
    pub async fn deliver(&mut self, plots: Vec<Point>) -> bool {
        require_zero_value();
        if plots.len() > DELIVERY_ROWS {
            return false;
        }
        let ids: Vec<_> = plots.into_iter().map(to_key).collect();
        let Some(rows) = self.0.load(ids.clone()).await else {
            return false;
        };
        let mut s = self.0.state.borrow_mut();
        s.restore(rows);
        let result = s.forward(&self.0.binding, &ids);
        s.release_read();
        result
    }
}
