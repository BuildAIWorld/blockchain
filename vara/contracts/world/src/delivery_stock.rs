use crate::*;
pub(crate) const ACCEPT: [u8; 16] = 0x474d0110546d9e968a66099900000000u128.to_be_bytes();

impl Geography {
    // Checkpoints are cumulative. Replays and out-of-order sends cannot issue stock twice.
    pub fn issued(&self) -> (u64, [u64; 2]) {
        (self.grid.revealed, [WOOD - self.wood, ORE - self.ore])
    }

    pub fn forward(&self, b: &Binding) -> bool {
        let data = (ACCEPT, self.issued()).encode();
        msg::send_bytes_with_gas(b.manifest.peers[manifest::LAND], data, 17_000_000_000, 0).is_ok()
    }
}

pub struct Distribution<'a>(pub &'a World);
#[service]
impl Distribution<'_> {
    #[export]
    pub async fn deliver(&mut self, plots: Vec<Point>) -> bool {
        require_zero_value();
        if !self.0.binding.active() || plots.is_empty() || plots.len() > DELIVERY_ROWS {
            return false;
        }
        let ids: Vec<_> = plots.into_iter().map(to_key).collect();
        let Some(rows) = self.0.load(ids.clone()).await else {
            return false;
        };
        ids.iter().all(|k| rows.iter().any(|r| r.0 == *k))
            && self.0.state.borrow().forward(&self.0.binding)
    }

    // The caller supplies only keys. Return the exact same bytes as Storage.Cells.
    #[export]
    pub async fn facts(
        &mut self,
        ids: Vec<u64>,
    ) -> Option<((u64, [u64; 2]), Vec<(u64, [[u8; 23]; 2])>)> {
        require_zero_value();
        let b = &self.0.binding;
        if !b.active()
            || !b.manifest.matches(manifest::LAND, msg::source())
            || ids.is_empty()
            || ids.len() > usize::from(limits::HARD.3)
            || ids.iter().any(|k| *k >= 1 << 40)
        {
            return None;
        }
        let issued = self.0.state.borrow().issued();
        let rows = self.0.load(ids).await?;
        (issued == self.0.state.borrow().issued()).then_some((issued, rows))
    }
}
