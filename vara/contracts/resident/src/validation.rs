use super::*;

pub fn valid(name: &str, model: u32, gender: u8) -> bool {
    model <= MODEL_COUNT && valid_profile(name, model, gender)
}
pub fn valid_profile(name: &str, model: u32, gender: u8) -> bool {
    model>0 && gender <= 2 && name.len() <= 96 &&
    !name.is_empty() && name.trim() == name && name.chars().count() <= 24 &&
    name.chars().any(char::is_alphanumeric) &&
    !name.chars().any(|c| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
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
