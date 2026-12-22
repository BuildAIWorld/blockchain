// Each reply must belong to the exact request and contain one complete SCALE result.
use sails_rs::{gstd::msg, prelude::*};
pub async fn ask<A: Encode, R: Decode>(
    peer: ActorId,
    mut header: [u8; 16],
    service: u8,
    args: A,
) -> Option<R> {
    let mut data = header.to_vec();
    args.encode_to(&mut data);
    let bytes = msg::send_bytes_for_reply(peer, data, 0, 0)
        .ok()?
        .await
        .ok()?;
    header[14] = service;
    let mut tail = bytes.strip_prefix(&header)?;
    let result = R::decode(&mut tail).ok()?;
    tail.is_empty().then_some(result)
}
