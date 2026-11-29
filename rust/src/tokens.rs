//! Rough token accounting: port of src/browser-control/core/perception/tokens.ts.

use serde::{Deserialize, Serialize};

/// Rough estimate for English UI text: about 4 bytes per token. Good enough to compare step sizes.
/// (The TypeScript original counts UTF-16 code units; for the ASCII-heavy outlines this is the same number.)
pub fn estimate_tokens(text: &str) -> u64 {
    text.len().div_ceil(4) as u64
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenSavings {
    /// Estimated tokens sent to the model for this step.
    pub sent: u64,
    /// Estimated tokens the full outline would have cost.
    pub full: u64,
    /// saved = full - sent; saved_pct is that as a whole-percent share of full (0 when full is 0).
    pub saved: u64,
    pub saved_pct: u64,
}

/// saved as a whole-percent share of full, rounded the same way as the TypeScript original (0 when full is 0).
pub fn saved_pct(saved: u64, full: u64) -> u64 {
    if full == 0 {
        0
    } else {
        (saved * 100 + full / 2) / full
    }
}

/// Compares what a step sent the model with what the full outline would have cost.
pub fn token_savings(full_text: &str, sent_text: &str) -> TokenSavings {
    let full = estimate_tokens(full_text);
    let sent = estimate_tokens(sent_text);
    let saved = full - sent;
    TokenSavings { sent, full, saved, saved_pct: saved_pct(saved, full) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimates_about_4_bytes_per_token_rounding_up() {
        assert_eq!(estimate_tokens(""), 0);
        assert_eq!(estimate_tokens("abcd"), 1);
        assert_eq!(estimate_tokens("abcde"), 2);
    }

    #[test]
    fn reports_sent_full_and_the_saving_as_a_whole_percent() {
        assert_eq!(
            token_savings(&"a".repeat(400), &"a".repeat(40)),
            TokenSavings { sent: 10, full: 100, saved: 90, saved_pct: 90 }
        );
    }

    #[test]
    fn is_zero_percent_for_an_empty_outline() {
        assert_eq!(token_savings("", ""), TokenSavings { sent: 0, full: 0, saved: 0, saved_pct: 0 });
    }
}
