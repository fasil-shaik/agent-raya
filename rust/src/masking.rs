//! Masking of sensitive field values wherever page content is returned: port of masking.ts (the outline's part).

use crate::capture::FieldFacts;

const SENSITIVE_TYPES: [&str; 3] = ["password", "hidden", "file"];

/// autocomplete values that mark a secret: `cc-*`, `one-time-code`, `current-password`, `new-password`,
/// at the start or after whitespace.
fn sensitive_autocomplete(value: &str) -> bool {
    const PREFIXES: [&str; 4] = ["cc-", "one-time-code", "current-password", "new-password"];
    PREFIXES.iter().any(|p| value.starts_with(p))
        || PREFIXES.iter().any(|p| value.contains(&format!(" {p}")))
}

/// `lit1.?lit2` as in the name regex: lit1, then zero or one any character, then lit2.
fn contains_opt(haystack: &str, lit1: &str, lit2: &str) -> bool {
    let mut start = 0;
    while let Some(pos) = haystack[start..].find(lit1) {
        let end = start + pos + lit1.len();
        let rest = &haystack[end..];
        if rest.starts_with(lit2) || rest.chars().nth(1).is_some() && rest[rest.chars().next().unwrap().len_utf8()..].starts_with(lit2) {
            return true;
        }
        start = end.max(start + 1);
    }
    false
}

/// Names, ids and labels of fields that hold a secret (case-insensitive).
fn sensitive_name(value: &str) -> bool {
    let h = value.to_lowercase();
    const PAIRS: [(&str, &str); 8] = [
        ("card", "num"),
        ("cc", "num"),
        ("credit", "card"),
        ("security", "code"),
        ("one", "time"),
        ("two", "factor"),
        ("verify", "code"),
        ("verification", "code"),
    ];
    if PAIRS.iter().any(|(a, b)| contains_opt(&h, a, b)) {
        return true;
    }
    const AUTH_PAIRS: [(&str, &str); 4] = [
        ("auth", "code"),
        ("authentication", "code"),
        ("authenticator", "code"),
        ("authorization", "code"),
    ];
    if AUTH_PAIRS.iter().any(|(a, b)| contains_opt(&h, a, b)) {
        return true;
    }
    const WORDS: [&str; 8] = ["cvv", "cvc", "csc", "otp", "totp", "2fa", "mfa", "passcode"];
    WORDS.iter().any(|w| h.contains(w)) || h.contains("password") || h.contains("passwd")
}

/// Digits only, 13 to 19 long, passing the Luhn check.
pub fn looks_like_card_number(value: &str) -> bool {
    if value.is_empty() || !value.chars().all(|c| c.is_ascii_digit() || c == ' ' || c == '-' || c.is_whitespace()) {
        return false;
    }
    let digits: Vec<u32> = value.chars().filter_map(|c| c.to_digit(10)).collect();
    if digits.len() < 13 || digits.len() > 19 {
        return false;
    }
    let mut sum = 0;
    for (i, &d0) in digits.iter().rev().enumerate() {
        let mut d = d0;
        if i % 2 == 1 {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
    }
    sum % 10 == 0
}

pub fn is_sensitive_field(facts: Option<&FieldFacts>, name: &str, value: &str) -> bool {
    if let Some(f) = facts {
        if f.field_type.as_deref().is_some_and(|t| SENSITIVE_TYPES.contains(&t)) {
            return true;
        }
        if f.autocomplete.as_deref().is_some_and(sensitive_autocomplete) {
            return true;
        }
    }
    let fact_name = facts.and_then(|f| f.name.clone()).unwrap_or_default();
    let fact_id = facts.and_then(|f| f.id.clone()).unwrap_or_default();
    if sensitive_name(&fact_name) || sensitive_name(&fact_id) || sensitive_name(name) {
        return true;
    }
    // Chrome already masks password values with bullets; keep them masked whatever the field says.
    if !value.is_empty() && value.chars().all(|c| c == '•' || c == '●' || c == '*') {
        return true;
    }
    looks_like_card_number(value)
}

/// A select option: its index and value identify it; its label is what the page shows.
pub struct OptionFacts<'a> {
    pub index: usize,
    pub value: &'a str,
    pub label: &'a str,
}

/// Whether an option's label may be printed. A label is what the page shows, so it is printed, except a card
/// number anywhere, and, in a sensitive select, a label that is the secret itself: one that repeats a value with
/// digits in it (a code), or that has no letters.
pub fn is_sensitive_label(option: &OptionFacts, sensitive_select: bool) -> bool {
    let label = option.label.trim();
    if looks_like_card_number(label) {
        return true;
    }
    if !sensitive_select || label.is_empty() {
        return false;
    }
    let value = option.value.trim().to_lowercase();
    let shown = label.to_lowercase();
    let repeats =
        value.chars().any(|c| c.is_ascii_digit()) && (shown == value || (value.len() >= 4 && shown.contains(&value)));
    repeats || !label.chars().any(|c| c.is_alphabetic())
}

pub const MASK: &str = "••••••";

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(field_type: Option<&str>, autocomplete: Option<&str>, name: Option<&str>) -> FieldFacts {
        FieldFacts {
            tag: "input".to_string(),
            field_type: field_type.map(str::to_string),
            autocomplete: autocomplete.map(str::to_string),
            name: name.map(str::to_string),
            id: None,
        }
    }

    #[test]
    fn luhn_card_numbers() {
        assert!(looks_like_card_number("4111 1111 1111 1111"));
        assert!(!looks_like_card_number("4111 1111 1111 1112"));
        assert!(!looks_like_card_number("12345"));
    }

    #[test]
    fn sensitive_fields() {
        assert!(is_sensitive_field(Some(&facts(Some("password"), None, None)), "Password", "x"));
        assert!(is_sensitive_field(Some(&facts(None, Some("one-time-code"), None)), "Code", "123456"));
        assert!(is_sensitive_field(Some(&facts(None, None, Some("card-number"))), "", "4111"));
        assert!(is_sensitive_field(None, "", "•••••"));
        assert!(is_sensitive_field(None, "", "4111111111111111"));
        assert!(!is_sensitive_field(None, "Notes", "hello"));
        // A promo, zip or postal code is not a secret.
        assert!(!is_sensitive_field(Some(&facts(None, Some("postal-code"), None)), "ZIP", "500001"));
    }
}
