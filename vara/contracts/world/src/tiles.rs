//! Read bounded subsets of the immutable cells selected from an atlas bitmap.
use crate::*;

pub struct WorldTiles<'a>(pub(crate) &'a cell::RefCell<Geography>);

#[service]
impl WorldTiles<'_> {
    #[export]
    pub fn cells(
        &self,
        cx: i32,
        cz: i32,
        offsets: Vec<u16>,
    ) -> Option<
        Vec<(
            (u64, u64, bool, i8, u32, u32, [u32; 2], u8),
            ([i32; 4], i32, u16, u8, bool, i8, i16, i16),
            (u8, u8, i16),
            ([i8; 4], u8, Option<i16>, Option<(u8, i16)>),
        )>,
    > {
        if !(-8192..8192).contains(&cx)
            || !(-8192..8192).contains(&cz)
            || !(1..=64).contains(&offsets.len())
            || offsets.last()? >= &4096
            || offsets.windows(2).any(|w| w[0] >= w[1])
        {
            return None;
        }
        let s = self.0.borrow();
        offsets
            .into_iter()
            .map(|offset| {
                let n = i32::from(offset);
                let key = id(cx * 64 + n % 64, cz * 64 + n / 64);
                let plot = s.plots.get(&key)?;
                let (kind, level, out) = plot.flow;
                let trend = s.corners(key).map(|p| p.1 as i8);
                Some((
                    s.cell_row(key, plot),
                    plot.surface_row(),
                    plot.habitat,
                    (trend, kind, level, out),
                ))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sails_rs::gstd::services::Service;

    #[test]
    fn sparse_chunk_is_atomic_and_refuses_bad_offsets() {
        let state = cell::RefCell::new(Geography::create([11; 32]));
        let view = WorldTiles(&state).expose(3);
        let w = state.borrow();
        for (&key, p) in &w.plots {
            let (x, z) = coords(key).unwrap();
            let offset = ((z & 63) * 64 + (x & 63)) as u16;
            let rows = view.cells(x >> 6, z >> 6, vec![offset]).unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0].0, w.cell_row(key, p));
            assert_eq!(rows[0].1, p.surface_row());
            assert_eq!(rows[0].2, p.habitat);
            assert_eq!(rows[0].3, ([0; 4], 0, None, None));
        }
        let (x, z) = coords(w.centers[0]).unwrap();
        let offset = ((z & 63) * 64 + (x & 63)) as u16;
        for invalid in [
            vec![],
            vec![offset, offset],
            vec![offset + 1, offset],
            vec![offset, offset + 2],
            vec![4096],
            vec![u16::MAX],
        ] {
            assert!(view.cells(x >> 6, z >> 6, invalid).is_none());
        }
        for n in [i32::MIN, -8193, 8192, i32::MAX] {
            assert!(view.cells(n, 0, vec![0]).is_none());
            assert!(view.cells(0, n, vec![0]).is_none());
        }
    }

    #[test]
    fn dense_batch_preserves_row_order_across_regions_and_world_edges() {
        for c in [-8192, -17, -2, -1, 0, 1, 2, 16, 8191] {
            let mut w = Geography::default();
            let base = if c == 8191 { 4032 } else { 0 };
            for n in base..base + 64 {
                let key = id(c * 64 + n % 64, c * 64 + n / 64);
                w.origin_corners(key, &[7; 32]);
                let plot = w.issue(key, 0, [7; 32], 0);
                w.plots.insert(key, plot);
            }
            let state = cell::RefCell::new(w);
            let view = WorldTiles(&state).expose(3);
            let offsets: Vec<u16> = (base as u16..base as u16 + 64).collect();
            let batch = view.cells(c, c, offsets.clone()).unwrap();
            assert_eq!(batch.len(), 64);
            for (i, row) in batch.iter().enumerate() {
                assert_eq!(
                    coords(row.0.0),
                    Some((64 * c + i as i32, 64 * c + base / 64))
                );
            }
            assert!(view.cells(c, c, (0..65).collect()).is_none());
            state.borrow_mut().grid.revealed = CAP;
            let closed = view.cells(c, c, offsets).unwrap();
            assert!(closed.iter().all(|row| row.0.7 == 0));
        }
    }
}
