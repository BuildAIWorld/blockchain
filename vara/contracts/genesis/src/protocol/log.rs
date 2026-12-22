use crate::*;

// Dense, one-based, never deleted. Small pages keep append costs bounded by
// a page plus the page directory, without a separate tree per record type.
#[derive(Encode)]
#[codec(crate = scale_codec)]
pub struct Log<T> {
    pages: Vec<Vec<T>>,
    len: u64,
}
impl<T> Default for Log<T> {
    fn default() -> Self {
        Self {
            pages: vec![],
            len: 0,
        }
    }
}
impl<T> Log<T> {
    const PAGE: u64 = 64;
    pub fn len(&self) -> u64 {
        self.len
    }
    fn offset(id: u64) -> Option<(usize, usize)> {
        let n = id.checked_sub(1)?;
        Some((
            usize::try_from(n / Self::PAGE).ok()?,
            (n % Self::PAGE) as usize,
        ))
    }
    pub fn get(&self, id: u64) -> Option<&T> {
        let (page, row) = Self::offset(id)?;
        self.pages.get(page)?.get(row)
    }
    pub fn get_mut(&mut self, id: u64) -> Option<&mut T> {
        let (page, row) = Self::offset(id)?;
        self.pages.get_mut(page)?.get_mut(row)
    }
    pub fn push(&mut self, record: T) -> u64 {
        self.len = self.len.checked_add(1).expect("log full");
        if (self.len - 1) % Self::PAGE == 0 {
            self.pages.push(Vec::new())
        }
        self.pages.last_mut().unwrap().push(record);
        self.len
    }
}

#[test]
fn dense_indices_handle_page_boundaries_and_never_alias_large_keys() {
    let mut log = Log::default();
    for i in 1..=193 {
        assert_eq!(log.push(i), i);
    }
    for i in 1..=193 {
        assert_eq!(log.get(i), Some(&i));
    }
    for i in [0, 194, 1 + (1u64 << 32), 1 + (1u64 << 38), u64::MAX] {
        assert!(log.get(i).is_none());
        assert!(log.get_mut(i).is_none());
    }
}
