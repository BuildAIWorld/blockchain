use crate::*;

pub(crate) fn execute(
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
