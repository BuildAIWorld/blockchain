use super::*;

fn valid(name: &str, model: u32, gender: u8) -> bool {
    model <= MODEL_COUNT && valid_profile(name, model, gender)
}
fn valid_profile(name: &str, model: u32, gender: u8) -> bool {
    model>0 && gender <= 2 && name.len() <= 96 &&
    !name.is_empty() && name.trim() == name && name.chars().count() <= 24 &&
    name.chars().any(char::is_alphanumeric) &&
    !name.chars().any(|c| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
}

impl Birth {
    pub(super) fn forward(
        &self,
        nonce: u128,
        tile: u64,
        name: String,
        model: u32,
        gender: u8,
        rules: u32,
        valid_before: u32,
        scope: (u32, u32),
        edition: Option<(u32, [u8; 32])>,
    ) -> CommandReply<bool> {
        if !self.binding.active(scope)
            || rules < RULE_VERSION
            || !(FEE / 10..=10 * FEE).contains(&msg::value())
            || msg::value() % (FEE / 100) != 0
            || nonce == 0
            || match edition {
                None => !valid(&name, model, gender),
                Some((revision, digest)) => {
                    revision == 0 || digest == [0; 32] || !valid_profile(&name, model, gender)
                }
            }
        {
            return CommandReply::new(false).with_value(msg::value());
        }
        let mut payload = if edition.is_some() {
            ENROLL_EDITION
        } else {
            self.entry
        }
        .to_vec();
        (
            msg::source(),
            msg::id(),
            nonce,
            tile,
            name,
            model,
            gender,
            rules,
            valid_before,
            scope,
        )
            .encode_to(&mut payload);
        if let Some(selected) = edition {
            selected.encode_to(&mut payload);
        }
        msg::send_bytes_with_gas(self.world, payload, 32_000_000_000, msg::value())
            .expect("send registration");
        CommandReply::new(true)
    }
}
#[test]
fn profile_limits() {
    for i in 1..=MODEL_COUNT {
        assert!(valid("星野", i, 0));
    }
    for name in ["", "  ", "a\nb", "bob\u{202e}", &"星".repeat(25)] {
        assert!(!valid(name, 1, 1));
    }
    assert!(valid(&"星".repeat(24), 24, 2));
    assert!(!valid("A", 0, 1) && !valid("A", 25, 1) && !valid("A", 1, 3));
}
